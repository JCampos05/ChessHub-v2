import request from 'supertest';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app.js';
import { logger } from '../../src/lib/logger.js';
import { closeReportPool } from '../../src/modules/reporting/report.compute.js';
import { bearer, grantScopedRole, sessionWithRole } from '../helpers/auth.js';
import { prisma, resetDb } from '../helpers/db.js';
import { binaryBody, loadWorkbook, sheetRows } from '../helpers/download.js';
import { GOLDEN_GAMES, GOLDEN_PLAYERS, seedStandings } from '../helpers/standings.js';

// Dónde se calcula cada reporte lo decide la prueba: en línea, en un hilo real o con un hilo que agota su tiempo
const mode = vi.hoisted(() => ({ value: 'inline' as 'inline' | 'thread' | 'timeout' }));

vi.mock('../../src/modules/reporting/report.compute.js', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../src/modules/reporting/report.compute.js')>();
  const { ReportTimeoutError } = await import('../../src/lib/worker-pool.js');

  const inline = original.createReportCompute({
    inlineMaxRows: Number.MAX_SAFE_INTEGER,
    createPool: () => {
      throw new Error('En línea no debe crearse un pool');
    },
  });
  const threaded = original.createReportCompute({
    inlineMaxRows: 0,
    createPool: () => original.createReportPool({ size: 1, timeoutMs: 20_000 }),
  });
  const timedOut = original.createReportCompute({
    inlineMaxRows: 0,
    createPool: () => ({
      run: () => Promise.reject(new ReportTimeoutError('standings', 50)),
      close: () => Promise.resolve(),
    }),
  });
  const pick = () => ({ inline, thread: threaded, timeout: timedOut })[mode.value];

  return {
    ...original,
    computeReport: ((task: never, input: never) => pick().compute(task, input)) as unknown as typeof original.computeReport,
    closeReportPool: () => threaded.close(),
  };
});

const app = createApp();
const MISSING_ID = '0192b3c4-5d6e-7f80-8192-a3b4c5d6e7f8';
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

describe('contrato y coherencia de los reportes (C-30, C-31, RF27 a RF30)', () => {
  beforeEach(resetDb);
  afterEach(() => {
    mode.value = 'inline';
    vi.restoreAllMocks();
  });
  afterAll(async () => {
    await closeReportPool();
    await prisma.$disconnect();
  });

  // Torneo finalizado sin copia: se deriva en cada lectura, así el cálculo pasa siempre por el decisor
  const seeded = () => seedStandings({ players: GOLDEN_PLAYERS, games: GOLDEN_GAMES, tournament: { status: 'FINISHED' } });

  const call = async (token: string | null, url: string) => {
    const req = request(app).get(`/api/v1${url}`);
    const res = await (token === null ? req : req.set(...bearer(token))).buffer(true).parse(binaryBody);
    const isJson = String(res.headers['content-type']).includes('application/json');
    return { status: res.status, headers: res.headers, body: res.body as Buffer, json: isJson ? JSON.parse(res.body.toString('utf8')) : null };
  };

  const READ_ROUTES = [
    '/reportes/clasificacion',
    '/reports/standings',
    '/reportes/analitica',
    '/reports/analytics',
    '/reportes/balance',
    '/reports/balance',
  ];
  const EXPORT_ROUTES = ['/reportes/exportar/excel', '/reports/export/excel', '/reportes/exportar/pdf', '/reports/export/pdf'];

  describe('rutas y alias', () => {
    it('las cinco rutas calificadas y sus alias responden 200 sin parámetros con el administrador', async () => {
      await seeded();
      const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');

      for (const url of [...READ_ROUTES, ...EXPORT_ROUTES]) {
        expect((await call(token, url)).status, url).toBe(200);
      }
    });

    it('las cinco rutas calificadas, sus alias y las auxiliares responden 401 sin token', async () => {
      const { tournament } = await seeded();
      const auxiliary = ['clasificacion', 'standings', 'desempates', 'tiebreaks'].map((name) => `/torneos/${tournament.id}/${name}`);

      for (const url of [...READ_ROUTES, ...EXPORT_ROUTES, ...auxiliary]) {
        const res = await call(null, url);
        expect(res.status, url).toBe(401);
        expect(res.json).toMatchObject({ status: 'error', statusCode: 401 });
      }
    });

    it('las rutas auxiliares de un torneo y sus alias responden 200', async () => {
      const { tournament } = await seeded();
      const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');

      for (const name of ['clasificacion', 'standings', 'desempates', 'tiebreaks']) {
        expect((await call(token, `/torneos/${tournament.id}/${name}`)).status, name).toBe(200);
      }
    });
  });

  describe('filtros', () => {
    it('cada filtro y cada alias de filtro responde 200', async () => {
      const { tournament, categoryIds } = await seeded();
      const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');
      const category = categoryIds.get('A')!;
      const range = 'desde=2026-01-01&hasta=2026-12-31';

      const urls = [
        `/reportes/clasificacion?torneoId=${tournament.id}&categoriaId=${category}&page=1&limit=5`,
        `/reportes/clasificacion?torneoId=${tournament.id}&desempates=wins,buchholz`,
        `/reportes/clasificacion?tournamentId=${tournament.id}&categoryId=${category}&tiebreaks=wins`,
        `/reportes/clasificacion?${range}&categoriaId=${category}`,
        `/reportes/analitica?torneoId=${tournament.id}&categoriaId=${category}&${range}`,
        `/reportes/analitica?from=2026-01-01&to=2026-12-31`,
        `/reportes/balance?torneoId=${tournament.id}&categoriaId=${category}&${range}`,
        `/reportes/balance?tournamentId=${tournament.id}&categoryId=${category}`,
        `/reportes/exportar/excel?reporte=analitica&torneoId=${tournament.id}&${range}`,
        `/reportes/exportar/excel?report=balance&categoryId=${category}`,
        `/reportes/exportar/pdf?tipo=standings&torneoId=${tournament.id}&desempates=wins`,
        `/torneos/${tournament.id}/clasificacion?categoriaId=${category}&page=1&limit=3&desempates=wins`,
        `/torneos/${tournament.id}/desempates?desempates=wins,buchholz`,
      ];
      for (const url of urls) expect((await call(token, url)).status, url).toBe(200);
    });
  });

  describe('errores documentados', () => {
    it('los parámetros inválidos responden 422 con el cuerpo de error estándar', async () => {
      const { tournament } = await seeded();
      const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');

      const urls = [
        '/reportes/clasificacion?torneoId=abc',
        '/reportes/clasificacion?page=0',
        '/reportes/clasificacion?desempates=nada',
        '/reportes/clasificacion?desde=2026-07-01&hasta=2026-06-01',
        '/reportes/analitica?categoriaId=abc',
        '/reportes/analitica?desde=ayer',
        '/reportes/balance?torneoId=abc',
        '/reportes/exportar/excel?reporte=otro',
        '/reportes/exportar/pdf?reporte=otro',
        `/torneos/${tournament.id}/clasificacion?limit=0`,
        `/torneos/${tournament.id}/desempates?desempates=nada`,
      ];
      for (const url of urls) {
        const res = await call(token, url);
        expect(res.status, url).toBe(422);
        expect(res.json, url).toMatchObject({ status: 'error', statusCode: 422 });
      }
    });

    it('un torneo inexistente o mal formado responde 404', async () => {
      await seeded();
      const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');

      const urls = [
        `/reportes/clasificacion?torneoId=${MISSING_ID}`,
        `/reportes/analitica?torneoId=${MISSING_ID}`,
        `/reportes/balance?torneoId=${MISSING_ID}`,
        `/reportes/exportar/excel?torneoId=${MISSING_ID}`,
        `/reportes/exportar/pdf?torneoId=${MISSING_ID}`,
        `/torneos/${MISSING_ID}/clasificacion`,
        `/torneos/${MISSING_ID}/desempates`,
        '/torneos/no-es-un-uuid/clasificacion',
      ];
      for (const url of urls) expect((await call(token, url)).status, url).toBe(404);
    });

    it('un torneo ajeno responde 403 OUT_OF_SCOPE y sin permiso 403 FORBIDDEN', async () => {
      const { tournament: assigned } = await seeded();
      const { tournament: foreign } = await seeded();
      const organizer = await sessionWithRole(app);
      await grantScopedRole(organizer.user.id, 'ORGANIZER', 'TOURNAMENT', assigned.id);
      const player = await sessionWithRole(app, 'PLAYER');

      const denied = await call(organizer.token, `/reportes/clasificacion?torneoId=${foreign.id}`);
      const forbidden = await call(player.token, `/reportes/clasificacion?torneoId=${assigned.id}`);

      expect(denied).toMatchObject({ status: 403, json: { code: 'OUT_OF_SCOPE' } });
      expect(forbidden).toMatchObject({ status: 403, json: { code: 'FORBIDDEN' } });
    });

    it('el orden de comprobaciones es 401, 403, 422 y 404', async () => {
      const { tournament } = await seeded();
      const admin = await sessionWithRole(app, 'FEDERATION_ADMIN');
      const treasurer = await sessionWithRole(app, 'TREASURER');
      const bad = `torneoId=${MISSING_ID}&desde=2026-07-01&hasta=2026-06-01`;

      // Sin token manda 401, aunque la consulta sea inválida y el torneo no exista
      expect((await call(null, `/reportes/analitica?${bad}`)).status).toBe(401);
      // Sin permiso manda 403, aunque la consulta sea inválida y el torneo no exista
      expect(await call(treasurer.token, `/reportes/analitica?${bad}`)).toMatchObject({ status: 403, json: { code: 'FORBIDDEN' } });
      expect((await call(treasurer.token, '/reportes/exportar/excel?reporte=otro')).status).toBe(403);
      // Con permiso, una consulta inválida manda 422 antes de buscar el torneo
      expect((await call(admin.token, `/reportes/analitica?${bad}`)).status).toBe(422);
      expect((await call(admin.token, `/reportes/clasificacion?${bad}`)).status).toBe(422);
      // Con la consulta válida, un torneo inexistente es 404
      expect((await call(admin.token, `/reportes/analitica?torneoId=${MISSING_ID}`)).status).toBe(404);
      expect((await call(admin.token, `/reportes/analitica?torneoId=${tournament.id}`)).status).toBe(200);
    });
  });

  describe('tiempo máximo del cálculo', () => {
    it('503 REPORT_TIMEOUT con Retry-After si el hilo excede el tiempo máximo', async () => {
      const { tournament } = await seeded();
      const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');
      mode.value = 'timeout';

      const urls = [
        `/reportes/clasificacion?torneoId=${tournament.id}`,
        `/reportes/analitica?torneoId=${tournament.id}`,
        '/reportes/balance',
        `/reportes/exportar/excel?torneoId=${tournament.id}`,
        '/reportes/exportar/pdf?reporte=balance',
      ];
      for (const url of urls) {
        const res = await call(token, url);
        expect(res.status, url).toBe(503);
        expect(res.headers['retry-after'], url).toBe('5');
        expect(res.json, url).toMatchObject({ status: 'error', statusCode: 503, code: 'REPORT_TIMEOUT' });
      }
    });

    it('con el cálculo a tiempo la misma consulta responde 200', async () => {
      const { tournament } = await seeded();
      const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');

      expect((await call(token, `/reportes/analitica?torneoId=${tournament.id}`)).status).toBe(200);
    });
  });

  describe('coherencia entre cálculo en línea y en hilo', () => {
    it('cada reporte es idéntico calculado en línea y en un hilo', async () => {
      const { tournament } = await seeded();
      const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');
      const debug = vi.spyOn(logger, 'debug');
      const urls = [
        `/reportes/clasificacion?torneoId=${tournament.id}&limit=100`,
        `/reportes/analitica?torneoId=${tournament.id}`,
        '/reportes/analitica',
        '/reportes/balance',
        `/torneos/${tournament.id}/desempates`,
      ];

      const results: Record<'inline' | 'thread', unknown[]> = { inline: [], thread: [] };
      for (const where of ['inline', 'thread'] as const) {
        mode.value = where;
        for (const url of urls) results[where].push((await call(token, url)).json);
      }

      expect(results.thread).toEqual(results.inline);
      expect(debug).toHaveBeenCalledWith(expect.anything(), 'Reporte calculado en línea');
      expect(debug).toHaveBeenCalledWith(expect.anything(), 'Reporte calculado en hilo');
    });

    it('las exportaciones tienen las mismas filas calculadas en línea y en un hilo', async () => {
      const { tournament } = await seeded();
      const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');
      const rowsOf = async (url: string) => {
        const workbook = await loadWorkbook((await call(token, url)).body);
        return workbook.worksheets.map((sheet) => [sheet.name, sheetRows(sheet)]);
      };
      const urls = [`/reportes/exportar/excel?torneoId=${tournament.id}`, '/reportes/exportar/excel?reporte=analitica'];

      mode.value = 'inline';
      const inline = [await rowsOf(urls[0]!), await rowsOf(urls[1]!)];
      mode.value = 'thread';
      const threaded = [await rowsOf(urls[0]!), await rowsOf(urls[1]!)];

      expect(threaded).toEqual(inline);
    });
  });

  describe('cabeceras de las exportaciones', () => {
    it('Excel y PDF informan su tipo y el nombre de archivo reporte-<tipo>-<fecha>', async () => {
      const { tournament } = await seeded();
      const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');
      const today = new Date().toISOString().slice(0, 10);

      const cases = [
        { url: `/reportes/exportar/excel?torneoId=${tournament.id}`, type: XLSX, file: `reporte-clasificacion-${today}.xlsx` },
        { url: '/reports/export/excel?reporte=analitica', type: XLSX, file: `reporte-analitica-${today}.xlsx` },
        { url: '/reportes/exportar/excel?reporte=balance', type: XLSX, file: `reporte-balance-${today}.xlsx` },
        { url: `/reportes/exportar/pdf?torneoId=${tournament.id}`, type: 'application/pdf', file: `reporte-clasificacion-${today}.pdf` },
        { url: '/reports/export/pdf?reporte=analitica', type: 'application/pdf', file: `reporte-analitica-${today}.pdf` },
        { url: '/reportes/exportar/pdf?reporte=balance', type: 'application/pdf', file: `reporte-balance-${today}.pdf` },
      ];
      for (const { url, type, file } of cases) {
        const res = await call(token, url);
        expect(res.status, url).toBe(200);
        expect(res.headers['content-type'], url).toContain(type);
        expect(res.headers['content-disposition'], url).toBe(`attachment; filename="${file}"`);
      }
    });
  });
});
