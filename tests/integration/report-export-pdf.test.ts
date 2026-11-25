import PDFDocument from 'pdfkit';
import request from 'supertest';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app.js';
import { bearer, grantScopedRole, sessionWithRole } from '../helpers/auth.js';
import { prisma, resetDb } from '../helpers/db.js';
import { binaryBody } from '../helpers/download.js';
import { GOLDEN_GAMES, GOLDEN_PLAYERS, seedStandings } from '../helpers/standings.js';

const app = createApp();
const MISSING_ID = '0192b3c4-5d6e-7f80-8192-a3b4c5d6e7f8';

describe('exportación a PDF (RF30, RN-07, ADR-006)', () => {
  beforeEach(resetDb);
  afterEach(() => {
    vi.restoreAllMocks();
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });

  const download = (token: string, query = '', path = '/api/v1/reportes/exportar/pdf') =>
    request(app).get(`${path}${query}`).set(...bearer(token)).buffer(true).parse(binaryBody);

  const errorOf = (body: Buffer) => JSON.parse(body.toString('utf8')) as { code: string };

  const seeded = () => seedStandings({ players: GOLDEN_PLAYERS, games: GOLDEN_GAMES });

  // El contenido del PDF va comprimido: se observa el texto que se le entrega al documento
  const capturedText = () => {
    const spy = vi.spyOn(PDFDocument.prototype, 'text');
    return () => spy.mock.calls.map(([text]) => String(text));
  };

  it('[RF30] responde un PDF con su tipo y nombre de archivo, que empieza con %PDF- y termina con %%EOF', async () => {
    const { tournament } = await seeded();
    const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');

    const res = await download(token, `?torneoId=${tournament.id}`).expect(200);

    expect(res.headers['content-type']).toContain('application/pdf');
    expect(res.headers['content-disposition']).toMatch(/^attachment; filename="reporte-clasificacion-\d{4}-\d{2}-\d{2}\.pdf"$/);
    expect(res.body.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    expect(res.body.toString('latin1').trimEnd().endsWith('%%EOF')).toBe(true);
    // Se envía por partes, sin calcular el tamaño de antemano
    expect(res.headers['content-length']).toBeUndefined();
  });

  it('[RF30] el texto de las filas es el de la tabla de la clasificación, en orden', async () => {
    const { tournament } = await seeded();
    const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');
    const written = capturedText();

    await download(token, `?torneoId=${tournament.id}`).expect(200);

    const lines = written();
    expect(lines[0]).toBe(`Clasificación · ${tournament.name}`);
    expect(lines).toContain('Clasificación');
    expect(lines.some((line) => line.startsWith('Pos. | Jugador | Club | Federación | Rating | Puntos'))).toBe(true);
    const rows = lines.filter((line) => line.includes(`Jugador p`) && line.includes(' | '));
    expect(rows).toHaveLength(6);
    expect(rows[0]).toMatch(new RegExp(`^1 \\| Jugador p6 ${tournament.id} \\|`));
  });

  it('la analítica y el balance también salen en PDF', async () => {
    await seeded();
    const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');
    const written = capturedText();

    const analytics = await download(token, '?reporte=analitica').expect(200);
    const balance = await download(token, '?reporte=balance').expect(200);
    const lines = written();

    expect(analytics.body.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    expect(balance.body.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    expect(lines).toContain('Analítica');
    expect(lines).toContain('Balance de ingresos y ocupación');
    expect(lines).toContain('Victorias de blancas | 4');
  });

  it('acepta el alias /reports/export/pdf', async () => {
    const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');

    const res = await download(token, '?report=standings', '/api/v1/reports/export/pdf').expect(200);

    expect(res.body.subarray(0, 5).toString('latin1')).toBe('%PDF-');
  });

  it('[RN-07] ningún texto del PDF lleva correo ni teléfono del jugador', async () => {
    const { tournament } = await seeded();
    await prisma.player.updateMany({ data: { email: 'secreto@example.com', phone: '6671234567' } });
    const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');
    const written = capturedText();

    for (const query of [`?torneoId=${tournament.id}`, '', '?reporte=analitica', '?reporte=balance']) {
      await download(token, query).expect(200);
    }

    const lines = written();
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.join('\n')).not.toMatch(/secreto@example\.com|6671234567/);
  });

  it('un reporte grande ocupa varias páginas y se genera igualmente', async () => {
    const players = Array.from({ length: 150 }, (_, index) => `q${index}`);
    const { tournament } = await seedStandings({ players, games: [], tournament: { maxPlayers: 200 } });
    const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');

    const res = await download(token, `?torneoId=${tournament.id}`).expect(200);

    const pages = res.body.toString('latin1').match(/\/Type \/Page(?!s)/g) ?? [];
    expect(pages.length).toBeGreaterThan(2);
    expect(res.body.toString('latin1').trimEnd().endsWith('%%EOF')).toBe(true);
  });

  describe('permisos y ámbito (ADR-022)', () => {
    it('401 sin token', async () => {
      await request(app).get('/api/v1/reportes/exportar/pdf').expect(401);
    });

    it('el balance exige report:balance y la analítica no se abre a tesorería', async () => {
      await seeded();
      const treasurer = await sessionWithRole(app, 'TREASURER');
      const arbiter = await sessionWithRole(app, 'ARBITER');

      await download(treasurer.token, '?reporte=balance').expect(200);
      await download(treasurer.token, '?reporte=analitica').expect(403);
      const denied = await download(arbiter.token, '?reporte=balance').expect(403);

      expect(errorOf(denied.body)).toMatchObject({ code: 'FORBIDDEN' });
    });

    it('un reporte desconocido responde 422', async () => {
      const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');

      await download(token, '?reporte=inexistente').expect(422);
    });

    it('[C-10] un organizador exporta solo su torneo y recibe 403 OUT_OF_SCOPE con uno ajeno', async () => {
      const { tournament: assigned } = await seeded();
      const { tournament: foreign } = await seeded();
      const { token, user } = await sessionWithRole(app);
      await grantScopedRole(user.id, 'ORGANIZER', 'TOURNAMENT', assigned.id);
      const written = capturedText();

      await download(token).expect(200);
      const denied = await download(token, `?torneoId=${foreign.id}`).expect(403);
      await download(token, `?torneoId=${MISSING_ID}`).expect(404);

      const lines = written();
      expect(lines.some((line) => line.includes(assigned.name))).toBe(true);
      expect(lines.some((line) => line.includes(foreign.id))).toBe(false);
      expect(errorOf(denied.body)).toMatchObject({ code: 'OUT_OF_SCOPE' });
    });
  });
});
