import PDFDocument from 'pdfkit';
import request from 'supertest';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app.js';
import { VALID_PASSWORD, bearer, sessionWithRole } from '../helpers/auth.js';
import { prisma, resetDb } from '../helpers/db.js';
import { binaryBody, loadWorkbook, sheetRows } from '../helpers/download.js';
import { GOLDEN_GAMES, GOLDEN_PLAYERS, seedStandings } from '../helpers/standings.js';

const app = createApp();

// Marcadores únicos y reconocibles por jugador: si aparece cualquiera, hubo una fuga
const marker = (index: number) => ({
  phone: `66700000${index}1`,
  email: `contacto.marcador${index}@ejemplo.mx`,
  birthDate: `2011-0${index + 1}-1${index}`,
  nationalId: `CURPMARCADOR0000${index}`,
});

describe('privacidad de los reportes y sus exportaciones (RN-07, C-15, RF30)', () => {
  beforeEach(resetDb);
  afterEach(() => {
    vi.restoreAllMocks();
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });

  async function scenario() {
    const seeded = await seedStandings({ players: GOLDEN_PLAYERS, games: GOLDEN_GAMES });
    const markers = GOLDEN_PLAYERS.map((_, index) => marker(index));
    for (const [index, key] of GOLDEN_PLAYERS.entries()) {
      const { phone, email, birthDate, nationalId } = markers[index]!;
      await prisma.player.update({
        where: { id: seeded.ids[key]! },
        data: { phone, email, birthDate: new Date(`${birthDate}T00:00:00.000Z`), nationalId, clubCode: 'CLUB1' },
      });
    }
    const admin = await sessionWithRole(app, 'FEDERATION_ADMIN');
    const adminRow = await prisma.user.findUniqueOrThrow({ where: { id: admin.user.id } });
    const forbidden = [
      ...markers.flatMap((one) => Object.values(one)),
      admin.email,
      admin.token,
      admin.refreshToken,
      adminRow.passwordHash,
      VALID_PASSWORD,
    ];
    return { ...seeded, admin, forbidden };
  }

  // Las siete rutas de lectura con y sin torneo, y las exportaciones de los tres reportes
  const readPaths = (tournamentId: string) => [
    '/reportes/clasificacion',
    `/reportes/clasificacion?torneoId=${tournamentId}`,
    '/reportes/analitica',
    `/reportes/analitica?torneoId=${tournamentId}`,
    '/reportes/balance',
    `/reportes/balance?torneoId=${tournamentId}`,
    `/torneos/${tournamentId}/clasificacion`,
    `/torneos/${tournamentId}/desempates`,
  ];
  const exportPaths = (tournamentId: string) =>
    ['excel', 'pdf'].flatMap((format) => [
      `/reportes/exportar/${format}?torneoId=${tournamentId}`,
      `/reportes/exportar/${format}`,
      `/reportes/exportar/${format}?reporte=analitica`,
      `/reportes/exportar/${format}?reporte=analitica&torneoId=${tournamentId}`,
      `/reportes/exportar/${format}?reporte=balance`,
    ]);

  it('[RN-07] ninguna respuesta de lectura contiene contacto, nacimiento, documento, tokens ni la contraseña', async () => {
    const { tournament, admin, forbidden } = await scenario();
    let names = '';

    for (const path of readPaths(tournament.id)) {
      const res = await request(app).get(`/api/v1${path}`).set(...bearer(admin.token)).expect(200);
      const serialized = JSON.stringify(res.body);
      names += serialized;
      for (const secret of forbidden) {
        expect(serialized.includes(secret), `GET ${path} contiene «${secret.slice(0, 14)}…»`).toBe(false);
      }
    }
    // No vacuidad: las respuestas sí traen a los jugadores
    expect(names).toContain(`Jugador p6 ${tournament.id}`);
  });

  it('[RF30] ninguna celda del .xlsx contiene un marcador, el correo del administrador ni sus credenciales', async () => {
    const { tournament, admin, forbidden } = await scenario();
    let cells = '';

    for (const path of exportPaths(tournament.id).filter((candidate) => candidate.includes('excel'))) {
      const res = await request(app).get(`/api/v1${path}`).set(...bearer(admin.token)).buffer(true).parse(binaryBody).expect(200);
      const workbook = await loadWorkbook(res.body);
      const text = workbook.worksheets.flatMap((sheet) => sheetRows(sheet).flat()).map(String).join('\n');
      cells += text;
      for (const secret of forbidden) {
        expect(text.includes(secret), `GET ${path} contiene «${secret.slice(0, 14)}…»`).toBe(false);
      }
    }
    expect(cells).toContain(`Jugador p6 ${tournament.id}`);
  });

  it('[RF30] ninguna fila del PDF contiene un marcador, el correo del administrador ni sus credenciales', async () => {
    const { tournament, admin, forbidden } = await scenario();
    const spy = vi.spyOn(PDFDocument.prototype, 'text');

    for (const path of exportPaths(tournament.id).filter((candidate) => candidate.includes('pdf'))) {
      await request(app).get(`/api/v1${path}`).set(...bearer(admin.token)).buffer(true).parse(binaryBody).expect(200);
    }

    const text = spy.mock.calls.map(([line]) => String(line)).join('\n');
    expect(text).toContain(`Jugador p6 ${tournament.id}`);
    for (const secret of forbidden) {
      expect(text.includes(secret), `el PDF contiene «${secret.slice(0, 14)}…»`).toBe(false);
    }
  });

  it('la prueba no es vacua: los marcadores existen en los jugadores guardados', async () => {
    const { ids } = await scenario();

    const player = await prisma.player.findUniqueOrThrow({ where: { id: ids.p1! } });

    expect(player).toMatchObject({ phone: marker(0).phone, email: marker(0).email, nationalId: marker(0).nationalId });
    expect(JSON.stringify(player)).toContain(marker(0).birthDate);
  });
});
