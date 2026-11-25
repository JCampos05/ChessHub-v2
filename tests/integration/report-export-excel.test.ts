import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { bearer, grantScopedRole, sessionWithRole } from '../helpers/auth.js';
import { prisma, resetDb } from '../helpers/db.js';
import { binaryBody, loadWorkbook, sheetRows } from '../helpers/download.js';
import { GOLDEN_GAMES, GOLDEN_ORDER, GOLDEN_PLAYERS, seedStandings } from '../helpers/standings.js';

const app = createApp();
const MISSING_ID = '0192b3c4-5d6e-7f80-8192-a3b4c5d6e7f8';
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

describe('exportación a Excel (RF30, RN-07, ADR-005)', () => {
  beforeEach(resetDb);
  afterAll(async () => {
    await prisma.$disconnect();
  });

  const download = (token: string, query = '', path = '/api/v1/reportes/exportar/excel') =>
    request(app).get(`${path}${query}`).set(...bearer(token)).buffer(true).parse(binaryBody);

  // Las respuestas de error llegan como JSON dentro del Buffer del parser binario
  const errorOf = (body: Buffer) => JSON.parse(body.toString('utf8')) as { code: string };

  const seeded = () => seedStandings({ players: GOLDEN_PLAYERS, games: GOLDEN_GAMES });
  const nameOf = (key: string, tournamentId: string) => `Jugador ${key} ${tournamentId}`;

  it('[RF30] responde con el tipo y el nombre de archivo del reporte y la fecha del día', async () => {
    await seeded();
    const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');

    const res = await download(token).expect(200);

    expect(res.headers['content-type']).toContain(XLSX);
    expect(res.headers['content-disposition']).toMatch(/^attachment; filename="reporte-clasificacion-\d{4}-\d{2}-\d{2}\.xlsx"$/);
    expect(res.headers['content-disposition']).toContain(new Date().toISOString().slice(0, 10));
    // Se envía por partes, sin calcular el tamaño de antemano
    expect(res.headers['content-length']).toBeUndefined();
  });

  it('[RF30] la clasificación de un torneo trae hoja, encabezados y una fila por jugador en orden', async () => {
    const { tournament } = await seeded();
    const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');

    const res = await download(token, `?torneoId=${tournament.id}`).expect(200);

    const workbook = await loadWorkbook(res.body);
    expect(workbook.worksheets.map((sheet) => sheet.name)).toEqual(['Clasificación']);
    const [headers, ...rows] = sheetRows(workbook.worksheets[0]!);
    expect(headers!.slice(0, 6)).toEqual(['Pos.', 'Jugador', 'Club', 'Federación', 'Rating', 'Puntos']);
    expect(rows.map((row) => row[1])).toEqual(GOLDEN_ORDER.map((key) => nameOf(key, tournament.id)));
    expect(rows[0]![0]).toBe(1);
    expect(rows[0]![5]).toBe(2.5);
  });

  it('el reporte de clasificación es el valor por omisión y acepta el alias de la ruta y del parámetro', async () => {
    const { tournament } = await seeded();
    const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');

    const byDefault = await download(token, `?torneoId=${tournament.id}`).expect(200);
    const alias = await download(token, `?tournamentId=${tournament.id}&tipo=standings`, '/api/v1/reports/export/excel').expect(200);

    const first = sheetRows((await loadWorkbook(byDefault.body)).worksheets[0]!);
    const second = sheetRows((await loadWorkbook(alias.body)).worksheets[0]!);
    expect(second).toEqual(first);
  });

  it('sin torneo la clasificación lista los tres primeros lugares de cada torneo', async () => {
    const { tournament } = await seeded();
    const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');

    const res = await download(token).expect(200);

    const workbook = await loadWorkbook(res.body);
    expect(workbook.worksheets.map((sheet) => sheet.name)).toEqual(['Clasificación global']);
    const [headers, ...rows] = sheetRows(workbook.worksheets[0]!);
    expect(headers).toEqual(['Torneo', 'Estado', 'Jugadores', 'Pos.', 'Jugador', 'Puntos']);
    expect(rows.map((row) => row[4])).toEqual(['p6', 'p1', 'p4'].map((key) => nameOf(key, tournament.id)));
    expect(rows.every((row) => row[2] === 6)).toBe(true);
  });

  it('[RF30] la analítica trae sus hojas y las cifras de las partidas', async () => {
    await seeded();
    const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');

    const res = await download(token, '?reporte=analitica').expect(200);

    const workbook = await loadWorkbook(res.body);
    expect(workbook.worksheets.map((sheet) => sheet.name)).toEqual([
      'Resumen',
      'Clubes',
      'Federaciones',
      'Rating',
      'Partidas por ronda',
      'Inscripciones',
      'Rendimiento',
      'Cuadro de honor',
      'Variación de Elo (estimada)',
    ]);
    const [headers, ...rows] = sheetRows(workbook.worksheets[0]!);
    expect(headers).toEqual(['Indicador', 'Valor']);
    expect(rows.slice(0, 5)).toEqual([
      ['Victorias de blancas', 4],
      ['Victorias de negras', 2],
      ['Tablas', 3],
      ['Partidas pendientes', 0],
      ['Partidas con resultado', 9],
    ]);
  });

  it('[RF29] el balance trae torneos, categorías y totales con los importes calculados', async () => {
    const { tournament, categoryIds, ids } = await seeded();
    await prisma.category.update({ where: { id: categoryIds.get('A')! }, data: { defaultCost: 33.33 } });
    await prisma.registration.updateMany({
      where: { tournamentId: tournament.id, playerId: { in: [ids.p1!, ids.p2!, ids.p3!] } },
      data: { paymentStatus: 'CONFIRMED' },
    });
    const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');

    const res = await download(token, '?reporte=balance').expect(200);

    const workbook = await loadWorkbook(res.body);
    expect(workbook.worksheets.map((sheet) => sheet.name)).toEqual(['Torneos', 'Categorías', 'Totales']);
    const totals = sheetRows(workbook.getWorksheet('Totales')!);
    expect(totals[1]).toEqual([6, 0, 3, 3, 99.99, 99.99, 199.98]);
    expect(sheetRows(workbook.getWorksheet('Torneos')!)[1]![0]).toBe(tournament.name);
  });

  it('un reporte sin datos genera el archivo solo con encabezados', async () => {
    const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');

    const res = await download(token, '?reporte=balance').expect(200);

    const workbook = await loadWorkbook(res.body);
    expect(sheetRows(workbook.getWorksheet('Torneos')!)).toHaveLength(1);
    expect(sheetRows(workbook.getWorksheet('Totales')!)[1]).toEqual([0, 0, 0, 0, 0, 0, 0]);
  });

  it('[RN-07] ninguna celda de ningún reporte lleva correo ni teléfono del jugador', async () => {
    const { tournament } = await seeded();
    await prisma.player.updateMany({ data: { email: 'secreto@example.com', phone: '6671234567' } });
    const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');

    for (const query of [`?torneoId=${tournament.id}`, '', '?reporte=analitica', `?reporte=analitica&torneoId=${tournament.id}`, '?reporte=balance']) {
      const res = await download(token, query).expect(200);
      const workbook = await loadWorkbook(res.body);
      const cells = workbook.worksheets.flatMap((sheet) => sheetRows(sheet).flat()).map(String);
      expect(cells.join('\n')).not.toMatch(/secreto@example\.com|6671234567/);
    }
  });

  it('[RF30] el cuerpo es un archivo .xlsx completo (paquete zip) que se envía en la misma respuesta', async () => {
    const { tournament } = await seeded();
    const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');

    const res = await download(token, `?torneoId=${tournament.id}`).expect(200);

    expect(res.body.subarray(0, 2).toString('latin1')).toBe('PK');
  });

  describe('permisos y ámbito (ADR-022)', () => {
    it('401 sin token', async () => {
      await request(app).get('/api/v1/reportes/exportar/excel').expect(401);
    });

    it('el balance exige report:balance: tesorería puede y un rol sin ese permiso no', async () => {
      await seeded();
      const treasurer = await sessionWithRole(app, 'TREASURER');
      const arbiter = await sessionWithRole(app, 'ARBITER');

      await download(treasurer.token, '?reporte=balance').expect(200);
      const denied = await download(arbiter.token, '?reporte=balance').expect(403);

      expect(errorOf(denied.body)).toMatchObject({ code: 'FORBIDDEN' });
    });

    it('la analítica y la clasificación no se abren a tesorería', async () => {
      const { token } = await sessionWithRole(app, 'TREASURER');

      await download(token, '?reporte=analitica').expect(403);
      await download(token).expect(403);
    });

    it('un reporte desconocido responde 422 y quien no tiene permiso recibe 403 antes que 422', async () => {
      const admin = await sessionWithRole(app, 'FEDERATION_ADMIN');
      const nobody = await sessionWithRole(app);

      await download(admin.token, '?reporte=inexistente').expect(422);
      await download(nobody.token, '?reporte=inexistente').expect(403);
    });

    it('[C-10] un organizador exporta solo su torneo y recibe 403 OUT_OF_SCOPE con uno ajeno', async () => {
      const { tournament: assigned } = await seeded();
      const { tournament: foreign } = await seeded();
      const { token, user } = await sessionWithRole(app);
      await grantScopedRole(user.id, 'ORGANIZER', 'TOURNAMENT', assigned.id);

      const own = await download(token).expect(200);
      const denied = await download(token, `?torneoId=${foreign.id}`).expect(403);
      await download(token, `?torneoId=${MISSING_ID}`).expect(404);

      const rows = sheetRows((await loadWorkbook(own.body)).worksheets[0]!).slice(1);
      expect(rows).toHaveLength(3);
      expect(rows.every((row) => String(row[4]).includes(assigned.id))).toBe(true);
      expect(errorOf(denied.body)).toMatchObject({ code: 'OUT_OF_SCOPE' });
    });
  });
});
