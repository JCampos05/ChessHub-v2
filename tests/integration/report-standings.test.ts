import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { bearer, grantScopedRole, sessionWithRole } from '../helpers/auth.js';
import { prisma, resetDb } from '../helpers/db.js';
import { GOLDEN_GAMES, GOLDEN_PLAYERS, seedStandings } from '../helpers/standings.js';

const app = createApp();

// Orden de la prueba dorada: p6 (2.5), p1, p4 y p2 con 2 (desempate), p3 (0.5) y p5 (0)
const ORDER = ['p6', 'p1', 'p4', 'p2', 'p3', 'p5'] as const;
const MISSING_ID = '0192b3c4-5d6e-7f80-8192-a3b4c5d6e7f8';

interface Entry {
  position: number;
  points: number;
  tiebreaks: Record<string, number>;
  categoryId: string | null;
  player: { id: string; fullName: string; clubCode: string | null; federation: string; rating: number | null };
}

describe('clasificación de un torneo (RF-RES-06, RF-RES-07, RF27, RN-07)', () => {
  beforeEach(resetDb);
  afterAll(async () => {
    await prisma.$disconnect();
  });

  const golden = (options: { categories?: Record<string, string> } = {}) =>
    seedStandings({ players: GOLDEN_PLAYERS, games: GOLDEN_GAMES, tournament: { status: 'IN_PROGRESS', roundsPlanned: 3 }, ...options });

  const standings = (token: string, query: string) =>
    request(app).get(`/api/v1/reportes/clasificacion?${query}`).set(...bearer(token));

  const entries = (body: { data: Entry[] }) => body.data;

  describe('GET /reportes/clasificacion?torneoId=', () => {
    it('[RF-RES-06] devuelve la clasificación de la prueba dorada con posición, puntos y jugador', async () => {
      const { tournament, ids } = await golden();
      const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');

      const res = await standings(token, `torneoId=${tournament.id}`).expect(200);

      expect(entries(res.body).map((row) => [row.player.id, row.position, row.points])).toEqual([
        [ids.p6, 1, 2.5],
        [ids.p1, 2, 2],
        [ids.p4, 3, 2],
        [ids.p2, 4, 2],
        [ids.p3, 5, 0.5],
        [ids.p5, 6, 0],
      ]);
      expect(res.body.meta).toEqual({ page: 1, limit: 20, total: 6, totalPages: 1 });
      expect(entries(res.body)[0]!.player.fullName).toBe(`Jugador p6 ${tournament.id}`);
    });

    it('[RF-RES-07] cada fila trae los desempates que se aplicaron', async () => {
      const { tournament } = await golden();
      const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');

      const res = await standings(token, `torneoId=${tournament.id}`).expect(200);

      const byName = new Map(entries(res.body).map((row) => [row.player.fullName, row.tiebreaks]));
      expect(byName.get(`Jugador p1 ${tournament.id}`)).toEqual({ BUCHHOLZ: 6.5 });
      expect(byName.get(`Jugador p4 ${tournament.id}`)).toEqual({ BUCHHOLZ: 2.5, BUCHHOLZ_CUT1: 2.5, SONNEBORN_BERGER: 1.25 });
    });

    it('[RF-RES-06] muestra club, federación y el rating vigente del jugador', async () => {
      const { tournament, ids } = await golden();
      const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');
      await prisma.player.update({ where: { id: ids.p1! }, data: { clubCode: 'BTO', federation: 'MEX', ratingElo: 1650 } });
      await prisma.playerRating.create({
        data: { playerId: ids.p2!, system: 'FIDE', pace: 'STANDARD', value: 1800, validFrom: new Date('2026-01-01T00:00:00.000Z') },
      });

      const res = await standings(token, `torneoId=${tournament.id}`).expect(200);

      const byId = new Map(entries(res.body).map((row) => [row.player.id, row.player]));
      expect(byId.get(ids.p1!)).toMatchObject({ clubCode: 'BTO', federation: 'MEX', rating: 1650 });
      expect(byId.get(ids.p2!)).toMatchObject({ rating: 1800 });
      expect(byId.get(ids.p5!)).toMatchObject({ clubCode: null, rating: null });
    });

    it('pagina la clasificación sin perder la posición general', async () => {
      const { tournament, ids } = await golden();
      const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');

      const res = await standings(token, `torneoId=${tournament.id}&page=2&limit=2`).expect(200);

      expect(entries(res.body).map((row) => [row.player.id, row.position])).toEqual([
        [ids.p4, 3],
        [ids.p2, 4],
      ]);
      expect(res.body.meta).toEqual({ page: 2, limit: 2, total: 6, totalPages: 3 });
    });

    it('una página fuera de rango devuelve la lista vacía con el total correcto', async () => {
      const { tournament } = await golden();
      const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');

      const res = await standings(token, `torneoId=${tournament.id}&page=9&limit=5`).expect(200);

      expect(res.body.data).toEqual([]);
      expect(res.body.meta).toMatchObject({ page: 9, total: 6 });
    });

    it('[P-63] con categoriaId renumera la posición dentro de la categoría y conserva puntos y desempates', async () => {
      const { tournament, ids, categoryIds } = await golden({ categories: { p2: 'B', p3: 'B', p5: 'B' } });
      const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');

      const res = await standings(token, `torneoId=${tournament.id}&categoriaId=${categoryIds.get('B')}`).expect(200);

      expect(entries(res.body).map((row) => [row.player.id, row.position, row.points])).toEqual([
        [ids.p2, 1, 2],
        [ids.p3, 2, 0.5],
        [ids.p5, 3, 0],
      ]);
      expect(entries(res.body)[0]!.tiebreaks).toEqual({ BUCHHOLZ: 2.5, BUCHHOLZ_CUT1: 2.5, SONNEBORN_BERGER: 0.5 });
      expect(entries(res.body).every((row) => row.categoryId === categoryIds.get('B'))).toBe(true);
    });

    it('una categoría sin jugadores devuelve la lista vacía, no un error', async () => {
      const { tournament } = await golden();
      const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');

      const res = await standings(token, `torneoId=${tournament.id}&categoriaId=${MISSING_ID}`).expect(200);

      expect(res.body).toEqual({ data: [], meta: { page: 1, limit: 20, total: 0, totalPages: 1 } });
    });

    it('[RF-RES-07] desempates cambia el orden: por victorias el jugador con más gana el empate', async () => {
      const { tournament, ids } = await golden();
      const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');

      const res = await standings(token, `torneoId=${tournament.id}&desempates=wins`).expect(200);

      expect(entries(res.body).map((row) => [row.player.id, row.position])).toEqual([
        [ids.p6, 1],
        [ids.p2, 2],
        [ids.p1, 3],
        [ids.p4, 3],
        [ids.p3, 5],
        [ids.p5, 6],
      ]);
    });

    it('acepta los nombres de los parámetros en inglés', async () => {
      const { tournament } = await golden();
      const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');

      const res = await request(app)
        .get(`/api/v1/reports/standings?tournamentId=${tournament.id}&limit=3`)
        .set(...bearer(token))
        .expect(200);

      expect(res.body.data).toHaveLength(3);
      expect(res.body.meta).toMatchObject({ limit: 3, total: 6 });
    });

    it('un torneo finalizado se sirve de la copia final y no de los resultados actuales', async () => {
      const { tournament, ids } = await golden();
      const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');
      await request(app).patch(`/api/v1/torneos/${tournament.id}/finalizado`).set(...bearer(token)).send({}).expect(200);
      await prisma.game.updateMany({ where: { tournamentId: tournament.id }, data: { result: 'BLACK_WINS' } });

      const res = await standings(token, `torneoId=${tournament.id}`).expect(200);

      expect(entries(res.body).map((row) => row.player.id)).toEqual(ORDER.map((key) => ids[key]));
      expect(entries(res.body)[0]!.points).toBe(2.5);
    });

    it('un torneo finalizado con un orden de desempates propio se calcula con ese orden', async () => {
      const { tournament, ids } = await golden();
      const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');
      await request(app).patch(`/api/v1/torneos/${tournament.id}/finalizado`).set(...bearer(token)).send({}).expect(200);

      const res = await standings(token, `torneoId=${tournament.id}&desempates=wins`).expect(200);

      expect(entries(res.body).map((row) => row.player.id).slice(0, 2)).toEqual([ids.p6, ids.p2]);
    });

    it('un torneo finalizado sin copia (anterior a la tabla) se deriva de los resultados', async () => {
      const { tournament, ids } = await seedStandings({
        players: GOLDEN_PLAYERS,
        games: GOLDEN_GAMES,
        tournament: { status: 'FINISHED', roundsPlanned: 3 },
      });
      const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');

      const res = await standings(token, `torneoId=${tournament.id}`).expect(200);

      expect(entries(res.body).map((row) => row.player.id)).toEqual(ORDER.map((key) => ids[key]));
    });

    it('un torneo sin jugadores responde 200 con la lista vacía', async () => {
      const { tournament } = await seedStandings({ players: [], games: [] });
      const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');

      const res = await standings(token, `torneoId=${tournament.id}`).expect(200);

      expect(res.body.data).toEqual([]);
    });
  });

  describe('permisos y errores', () => {
    it('401 sin token', async () => {
      const { tournament } = await golden();

      const res = await request(app).get(`/api/v1/reportes/clasificacion?torneoId=${tournament.id}`).expect(401);

      expect(res.body).toMatchObject({ status: 'error', statusCode: 401 });
    });

    it('200 para el creador del torneo con una asignación sobre él', async () => {
      const { tournament } = await golden();
      const { token, user } = await sessionWithRole(app);
      await prisma.tournament.update({ where: { id: tournament.id }, data: { createdById: user.id } });
      await grantScopedRole(user.id, 'ORGANIZER', 'TOURNAMENT', tournament.id);

      await standings(token, `torneoId=${tournament.id}`).expect(200);
    });

    it('403 FORBIDDEN sin ningún rol con el permiso', async () => {
      const { tournament } = await golden();
      const { token } = await sessionWithRole(app);

      const res = await standings(token, `torneoId=${tournament.id}`).expect(403);

      expect(res.body).toMatchObject({ code: 'FORBIDDEN' });
    });

    it('403 FORBIDDEN para un rol que no lee reportes (árbitro y tesorería)', async () => {
      const { tournament } = await golden();
      for (const role of ['ARBITER', 'TREASURER']) {
        const { token } = await sessionWithRole(app, role);
        const res = await standings(token, `torneoId=${tournament.id}`).expect(403);
        expect(res.body).toMatchObject({ code: 'FORBIDDEN' });
      }
    });

    it('403 OUT_OF_SCOPE con el torneo de otro organizador', async () => {
      const { tournament } = await golden();
      const other = await seedStandings({ players: [], games: [] });
      const { token, user } = await sessionWithRole(app);
      await grantScopedRole(user.id, 'ORGANIZER', 'TOURNAMENT', other.tournament.id);

      const res = await standings(token, `torneoId=${tournament.id}`).expect(403);

      expect(res.body).toMatchObject({ code: 'OUT_OF_SCOPE' });
    });

    it('404 con un torneo inexistente o dado de baja', async () => {
      const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');
      const { tournament } = await seedStandings({ players: [], games: [], tournament: { isActive: false } });

      await standings(token, `torneoId=${MISSING_ID}`).expect(404);
      await standings(token, `torneoId=${tournament.id}`).expect(404);
    });

    it('422 con parámetros inválidos, con el detalle por campo en español', async () => {
      const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');

      const res = await standings(token, 'torneoId=abc&page=0&desempates=azar').expect(422);

      expect(res.body).toMatchObject({ status: 'error', statusCode: 422 });
      const fields = (res.body.errors as Array<{ field: string }>).map((error) => error.field);
      expect(fields).toEqual(expect.arrayContaining(['torneoId', 'page', 'desempates']));
    });

    it('el 403 de permiso llega antes que el 422 de la consulta', async () => {
      const { token } = await sessionWithRole(app);

      await standings(token, 'torneoId=abc').expect(403);
    });

    it('el 422 de la consulta llega antes que el 404 del torneo', async () => {
      const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');

      await standings(token, `torneoId=${MISSING_ID}&page=0`).expect(422);
    });
  });

  describe('rutas auxiliares del torneo', () => {
    it('GET /torneos/:id/clasificacion devuelve lo mismo que el reporte con torneoId', async () => {
      const { tournament } = await golden();
      const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');

      const aux = await request(app).get(`/api/v1/torneos/${tournament.id}/clasificacion`).set(...bearer(token)).expect(200);
      const report = await standings(token, `torneoId=${tournament.id}`).expect(200);

      expect(aux.body).toEqual(report.body);
    });

    it('el alias /tournaments/:id/standings acepta categoría, página y desempates', async () => {
      const { tournament, ids } = await golden();
      const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');

      const res = await request(app)
        .get(`/api/v1/tournaments/${tournament.id}/standings?limit=1&page=2&desempates=wins`)
        .set(...bearer(token))
        .expect(200);

      expect(entries(res.body).map((row) => row.player.id)).toEqual([ids.p2]);
    });

    it('GET /torneos/:id/desempates devuelve el orden aplicado y los valores por jugador', async () => {
      const { tournament, ids } = await golden();
      const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');

      const res = await request(app).get(`/api/v1/torneos/${tournament.id}/desempates`).set(...bearer(token)).expect(200);

      expect(res.body.order).toEqual(['BUCHHOLZ', 'BUCHHOLZ_CUT1', 'SONNEBORN_BERGER', 'WINS', 'DIRECT_ENCOUNTER']);
      expect(res.body.available).toContain('PROGRESSIVE');
      expect(res.body.data).toHaveLength(6);
      expect(res.body.data[0]).toMatchObject({ position: 1, playerId: ids.p6, points: 2.5 });
      expect(res.body.data[1]).toMatchObject({ playerId: ids.p1, tiebreaks: { BUCHHOLZ: 6.5 } });
    });

    it('/tournaments/:id/tiebreaks con un orden propio lo devuelve y lo usa', async () => {
      const { tournament, ids } = await golden();
      const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');

      const res = await request(app)
        .get(`/api/v1/tournaments/${tournament.id}/tiebreaks?desempates=wins`)
        .set(...bearer(token))
        .expect(200);

      expect(res.body.order).toEqual(['WINS']);
      expect(res.body.data.map((row: { playerId: string }) => row.playerId).slice(0, 2)).toEqual([ids.p6, ids.p2]);
      expect(res.body.data[1].tiebreaks).toEqual({ WINS: 2 });
    });

    it.each(['clasificacion', 'desempates'])('/%s: 401, 403, 403 OUT_OF_SCOPE, 404 y 422', async (route) => {
      const { tournament } = await golden();
      const other = await seedStandings({ players: [], games: [] });
      const noRole = await sessionWithRole(app);
      const scoped = await sessionWithRole(app);
      await grantScopedRole(scoped.user.id, 'ORGANIZER', 'TOURNAMENT', other.tournament.id);
      const admin = await sessionWithRole(app, 'FEDERATION_ADMIN');
      const url = (id: string, query = '') => `/api/v1/torneos/${id}/${route}${query}`;

      await request(app).get(url(tournament.id)).expect(401);
      expect((await request(app).get(url(tournament.id)).set(...bearer(noRole.token)).expect(403)).body).toMatchObject({ code: 'FORBIDDEN' });
      expect((await request(app).get(url(tournament.id)).set(...bearer(scoped.token)).expect(403)).body).toMatchObject({
        code: 'OUT_OF_SCOPE',
      });
      await request(app).get(url(MISSING_ID)).set(...bearer(admin.token)).expect(404);
      await request(app).get(url('no-es-un-id')).set(...bearer(admin.token)).expect(404);
      await request(app).get(url(tournament.id, '?desempates=azar')).set(...bearer(admin.token)).expect(422);
    });
  });

  describe('[RN-07] privacidad', () => {
    it('ninguna respuesta trae teléfono, correo, fecha de nacimiento ni identificaciones de los jugadores', async () => {
      const { tournament, ids } = await golden();
      const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');
      await prisma.player.update({
        where: { id: ids.p1! },
        data: {
          phone: '6671234567',
          email: 'privado-p1@correo.test',
          birthDate: new Date('2011-07-08T00:00:00.000Z'),
          nationalId: 'CURP-SECRETA-P1',
          fideId: '9988776',
        },
      });
      const urls = [
        `/api/v1/reportes/clasificacion?torneoId=${tournament.id}`,
        `/api/v1/torneos/${tournament.id}/clasificacion`,
        `/api/v1/torneos/${tournament.id}/desempates`,
        '/api/v1/reportes/clasificacion',
      ];

      for (const url of urls) {
        const res = await request(app).get(url).set(...bearer(token)).expect(200);
        const text = JSON.stringify(res.body);
        for (const secret of ['6671234567', 'privado-p1@correo.test', '2011-07-08', 'CURP-SECRETA-P1', '9988776']) {
          expect(text).not.toContain(secret);
        }
        // No vacuidad: el jugador sí aparece, solo que sin sus datos privados
        expect(text).toContain(`Jugador p1 ${tournament.id}`);
      }
    });
  });
});
