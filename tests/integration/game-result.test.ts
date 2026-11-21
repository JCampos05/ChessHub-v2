import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { bearer, grantScopedRole, sessionWithRole } from '../helpers/auth.js';
import { prisma, resetDb } from '../helpers/db.js';
import { setupRound } from '../helpers/results.js';

const app = createApp();

const put = (token: string, id: string, body: unknown, path = 'resultado') =>
  request(app)
    .put(`/api/v1/partidas/${id}/${path}`)
    .set(...bearer(token))
    .send(body as object);

describe('resultado de una partida (RF-RES-01, RF-RES-05, RF-RES-08)', () => {
  beforeEach(resetDb);
  afterAll(async () => {
    await prisma.$disconnect();
  });

  describe('autenticación y permisos', () => {
    it('401 sin token', async () => {
      const { games } = await setupRound();
      await request(app).put(`/api/v1/partidas/${games[0]!.id}/resultado`).send({ result: '1-0' }).expect(401);
      await request(app).patch(`/api/v1/partidas/${games[0]!.id}/resultado`).send({ result: '1-0' }).expect(401);
      await request(app).get(`/api/v1/partidas/${games[0]!.id}/historial-resultados`).expect(401);
    });

    it('403 FORBIDDEN sin rol y con un rol sin game:manage, y no registra nada', async () => {
      const { games } = await setupRound();
      for (const role of [undefined, 'PLAYER', 'TREASURER']) {
        const { token } = await sessionWithRole(app, role);
        const res = await put(token, games[0]!.id, { result: '1-0' }).expect(403);
        expect(res.body.code).toBe('FORBIDDEN');
      }
      expect((await prisma.game.findUniqueOrThrow({ where: { id: games[0]!.id } })).result).toBe('PENDING');
      expect(await prisma.gameResultHistory.count()).toBe(0);
    });

    it('403 OUT_OF_SCOPE con un árbitro de otro torneo; 200 con el árbitro del torneo', async () => {
      const { games } = await setupRound();
      const other = await setupRound();
      const { token, user } = await sessionWithRole(app);
      await grantScopedRole(user.id, 'ARBITER', 'TOURNAMENT', other.tournament.id);

      const denied = await put(token, games[0]!.id, { result: '1-0' }).expect(403);
      expect(denied.body.code).toBe('OUT_OF_SCOPE');
      await put(token, other.games[0]!.id, { result: '1-0' }).expect(200);
    });

    it('404 con un id inexistente, mal formado o de una partida dada de baja', async () => {
      const { games } = await setupRound();
      const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');
      await prisma.game.update({ where: { id: games[0]!.id }, data: { isActive: false } });

      await put(token, randomUUID(), { result: '1-0' }).expect(404);
      await put(token, 'no-es-uuid', { result: '1-0' }).expect(404);
      await put(token, games[0]!.id, { result: '1-0' }).expect(404);
    });
  });

  describe('registro del resultado', () => {
    it('[AC-01] 200 con la partida actualizada, versión 2 y una fila de historial', async () => {
      const { games, tournament } = await setupRound({ tables: 2 });
      const { token, user } = await sessionWithRole(app, 'ARBITER');

      const res = await put(token, games[0]!.id, { result: 'WHITE_WINS' }).expect(200);

      expect(res.body).toMatchObject({ id: games[0]!.id, result: 'WHITE_WINS', version: 2 });
      expect(res.body.playedAt).toBeTruthy();
      const history = await prisma.gameResultHistory.findMany();
      expect(history).toHaveLength(1);
      expect(history[0]).toMatchObject({
        gameId: games[0]!.id,
        previousResult: 'PENDING',
        newResult: 'WHITE_WINS',
        changedById: user.id,
        isCorrection: false,
        reason: null,
      });
      expect((await prisma.tournament.findUniqueOrThrow({ where: { id: tournament.id } })).status).toBe('ROUND_IN_PROGRESS');
    });

    it('acepta alias de resultado, de campos y de ruta con PUT y PATCH', async () => {
      const { games } = await setupRound({ tables: 4 });
      const { token } = await sessionWithRole(app, 'ARBITER');
      const base = '/api/v1/partidas';

      await request(app).put(`${base}/${games[0]!.id}/resultado`).set(...bearer(token)).send({ result: '1-0' }).expect(200);
      await request(app).patch(`${base}/${games[1]!.id}/resultado`).set(...bearer(token)).send({ resultado: 'negras' }).expect(200);
      await request(app).put('/api/v1/games/' + games[2]!.id + '/result').set(...bearer(token)).send({ result: 'tablas', motivo: 'Acuerdo' }).expect(200);
      await request(app).patch('/api/v1/games/' + games[3]!.id + '/result').set(...bearer(token)).send({ result: '1/2-1/2' }).expect(200);

      const results = await prisma.game.findMany({ orderBy: { createdAt: 'asc' } });
      expect(results.map((game) => game.result).sort()).toEqual(['BLACK_WINS', 'DRAW', 'DRAW', 'WHITE_WINS']);
      expect((await prisma.gameResultHistory.findFirstOrThrow({ where: { reason: 'Acuerdo' } })).newResult).toBe('DRAW');
    });

    it('[AC-01] deja la bitácora RESULT y el evento game.result_recorded sin datos personales', async () => {
      const { games, tournament, round } = await setupRound({ tables: 2 });
      const { token, user } = await sessionWithRole(app, 'ARBITER');

      await put(token, games[0]!.id, { result: '0-1', reason: 'Captura en mesa' }).expect(200);

      const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: 'RESULT' } });
      expect(audit).toMatchObject({
        actorId: user.id,
        entityType: 'game',
        entityId: games[0]!.id,
        before: { result: 'PENDING', version: 1 },
        after: { result: 'BLACK_WINS', version: 2, isCorrection: false, reason: 'Captura en mesa' },
      });
      expect(audit.requestId).toBeTruthy();
      const event = await prisma.domainEvent.findFirstOrThrow({ where: { type: 'game.result_recorded' } });
      expect(event).toMatchObject({ aggregateType: 'game', aggregateId: games[0]!.id, actorId: user.id });
      expect(event.payload).toEqual({
        tournamentId: tournament.id,
        roundId: round.id,
        gameId: games[0]!.id,
        previousResult: 'PENDING',
        result: 'BLACK_WINS',
        isCorrection: false,
        roundFinished: false,
      });
    });

    it('[AC-05] corregir guarda motivo e is_correction, sube la versión y conserva playedAt', async () => {
      const { games } = await setupRound({ tables: 2 });
      const { token } = await sessionWithRole(app, 'ARBITER');
      const first = await put(token, games[0]!.id, { result: '1-0' }).expect(200);

      const res = await put(token, games[0]!.id, { result: '0-1', reason: 'Error de captura' }).expect(200);

      expect(res.body).toMatchObject({ result: 'BLACK_WINS', version: 3, playedAt: first.body.playedAt });
      const [latest] = await prisma.gameResultHistory.findMany({ orderBy: { createdAt: 'desc' } });
      expect(latest).toMatchObject({
        previousResult: 'WHITE_WINS',
        newResult: 'BLACK_WINS',
        isCorrection: true,
        reason: 'Error de captura',
      });
      expect(await prisma.gameResultHistory.count()).toBe(2);
    });

    it('[AC-06] el mismo resultado responde 200 sin historial, versión, bitácora ni evento nuevos', async () => {
      const { games } = await setupRound({ tables: 2 });
      const { token } = await sessionWithRole(app, 'ARBITER');
      await put(token, games[0]!.id, { result: '1-0' }).expect(200);

      const res = await put(token, games[0]!.id, { result: 'blancas' }).expect(200);

      expect(res.body).toMatchObject({ result: 'WHITE_WINS', version: 2 });
      expect(await prisma.gameResultHistory.count()).toBe(1);
      expect(await prisma.auditLog.count({ where: { action: 'RESULT' } })).toBe(1);
      expect(await prisma.domainEvent.count({ where: { type: 'game.result_recorded' } })).toBe(1);
    });

    it('la versión que coincide permite registrar y la que no coincide responde 409 VERSION_CONFLICT', async () => {
      const { games } = await setupRound({ tables: 2 });
      const { token } = await sessionWithRole(app, 'ARBITER');

      await put(token, games[0]!.id, { result: '1-0', version: 1 }).expect(200);
      const stale = await put(token, games[0]!.id, { result: '0-1', version: 1 }).expect(409);

      expect(stale.body.code).toBe('VERSION_CONFLICT');
      expect((await prisma.game.findUniqueOrThrow({ where: { id: games[0]!.id } })).result).toBe('WHITE_WINS');
      expect(await prisma.gameResultHistory.count()).toBe(1);
    });

    it('un resultado igual con versión vieja también es conflicto (la versión se comprueba primero)', async () => {
      const { games } = await setupRound({ tables: 2 });
      const { token } = await sessionWithRole(app, 'ARBITER');
      await put(token, games[0]!.id, { result: '1-0' }).expect(200);

      const res = await put(token, games[0]!.id, { result: '1-0', version: 1 }).expect(409);

      expect(res.body.code).toBe('VERSION_CONFLICT');
    });
  });

  describe('estado de la ronda y del torneo', () => {
    it.each(['PENDING', 'FINISHED'] as const)('[AC-03] 409 ROUND_NOT_IN_PROGRESS con la ronda en %s y no cambia nada', async (roundStatus) => {
      const { games } = await setupRound({ roundStatus, tournamentStatus: 'IN_PROGRESS' });
      const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');

      const res = await put(token, games[0]!.id, { result: '1-0' }).expect(409);

      expect(res.body.code).toBe('ROUND_NOT_IN_PROGRESS');
      expect((await prisma.game.findUniqueOrThrow({ where: { id: games[0]!.id } })).version).toBe(1);
      expect(await prisma.gameResultHistory.count()).toBe(0);
      expect(await prisma.auditLog.count()).toBe(0);
      expect(await prisma.domainEvent.count()).toBe(0);
    });

    it('409 con el torneo cancelado aunque la ronda siga en curso', async () => {
      const { games } = await setupRound({ tournamentStatus: 'CANCELLED' });
      const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');

      const res = await put(token, games[0]!.id, { result: '1-0' }).expect(409);

      expect(res.body.code).toBe('ROUND_NOT_IN_PROGRESS');
    });

    it('[AC-07] la última partida cierra la ronda y el estado del torneo no cambia', async () => {
      const { games, tournament, round } = await setupRound({ tables: 2 });
      const { token } = await sessionWithRole(app, 'ARBITER');

      await put(token, games[0]!.id, { result: '1-0' }).expect(200);
      expect((await prisma.round.findUniqueOrThrow({ where: { id: round.id } })).status).toBe('IN_PROGRESS');
      await put(token, games[1]!.id, { result: '1/2-1/2' }).expect(200);

      const closed = await prisma.round.findUniqueOrThrow({ where: { id: round.id } });
      expect(closed.status).toBe('FINISHED');
      expect(closed.finishedAt).toBeInstanceOf(Date);
      expect((await prisma.tournament.findUniqueOrThrow({ where: { id: tournament.id } })).status).toBe('ROUND_IN_PROGRESS');
      const audit = await prisma.auditLog.findFirstOrThrow({ where: { entityType: 'round', action: 'STATE_CHANGE' } });
      expect(audit).toMatchObject({
        entityId: round.id,
        before: { status: 'IN_PROGRESS' },
        after: { status: 'FINISHED' },
      });
      const events = await prisma.domainEvent.findMany({ orderBy: { occurredAt: 'asc' } });
      expect(events.map((event) => (event.payload as { roundFinished: boolean }).roundFinished)).toEqual([false, true]);
    });

    it('después de cerrada la ronda no se corrige un resultado (409)', async () => {
      const { games } = await setupRound();
      const { token } = await sessionWithRole(app, 'ARBITER');
      await put(token, games[0]!.id, { result: '1-0' }).expect(200);

      const res = await put(token, games[0]!.id, { result: '0-1' }).expect(409);

      expect(res.body.code).toBe('ROUND_NOT_IN_PROGRESS');
    });
  });

  describe('validación del cuerpo (AC-08)', () => {
    it.each([
      ['cuerpo vacío', {}],
      ['PENDING', { result: 'PENDING' }],
      ['GANA', { result: 'GANA' }],
      ['texto vacío', { result: '' }],
      ['número', { result: 1 }],
      ['motivo de 501 caracteres', { result: '1-0', reason: 'x'.repeat(501) }],
      ['motivo que no es texto', { result: '1-0', reason: 5 }],
      ['versión no numérica', { result: '1-0', version: 'uno' }],
      ['versión cero', { result: '1-0', version: 0 }],
      ['versión decimal', { result: '1-0', version: 1.5 }],
      ['campo desconocido', { result: '1-0', extra: true }],
    ])('400 con %s y no registra nada', async (_name, body) => {
      const { games } = await setupRound();
      const { token } = await sessionWithRole(app, 'ARBITER');

      const res = await put(token, games[0]!.id, body).expect(400);

      expect(res.body.code).toBe('VALIDATION_ERROR');
      expect((await prisma.game.findUniqueOrThrow({ where: { id: games[0]!.id } })).version).toBe(1);
      expect(await prisma.gameResultHistory.count()).toBe(0);
    });

    it('un motivo vacío o en blanco equivale a no enviarlo', async () => {
      const { games } = await setupRound({ tables: 2 });
      const { token } = await sessionWithRole(app, 'ARBITER');

      await put(token, games[0]!.id, { result: '1-0', reason: '   ' }).expect(200);

      expect((await prisma.gameResultHistory.findFirstOrThrow()).reason).toBeNull();
    });
  });

  describe('GET /partidas/:id/historial-resultados (RF-RES-05, RN-09)', () => {
    it('devuelve la captura y la corrección, de la más reciente a la más antigua', async () => {
      const { games } = await setupRound({ tables: 2 });
      const { token, user } = await sessionWithRole(app, 'ARBITER');
      await put(token, games[0]!.id, { result: '1-0' }).expect(200);
      await put(token, games[0]!.id, { result: '0-1', reason: 'Corrección' }).expect(200);

      const res = await request(app)
        .get(`/api/v1/partidas/${games[0]!.id}/historial-resultados`)
        .set(...bearer(token))
        .expect(200);

      expect(res.body.meta).toMatchObject({ page: 1, total: 2 });
      expect(res.body.data).toHaveLength(2);
      expect(res.body.data[0]).toMatchObject({
        gameId: games[0]!.id,
        previousResult: 'WHITE_WINS',
        newResult: 'BLACK_WINS',
        changedById: user.id,
        reason: 'Corrección',
        isCorrection: true,
      });
      expect(res.body.data[1]).toMatchObject({ previousResult: 'PENDING', newResult: 'WHITE_WINS', isCorrection: false });
      expect(res.body.data[0].createdAt).toBeTruthy();
    });

    it('pagina, y la lee cualquier usuario autenticado, también con el alias en inglés', async () => {
      const { games } = await setupRound({ tables: 2 });
      const { token } = await sessionWithRole(app, 'ARBITER');
      await put(token, games[0]!.id, { result: '1-0' }).expect(200);
      await put(token, games[0]!.id, { result: '0-1' }).expect(200);
      const reader = await sessionWithRole(app);

      const res = await request(app)
        .get(`/api/v1/games/${games[0]!.id}/result-history?limit=1&page=2`)
        .set(...bearer(reader.token))
        .expect(200);

      expect(res.body.meta).toMatchObject({ page: 2, limit: 1, total: 2, totalPages: 2 });
      expect(res.body.data).toHaveLength(1);
      expect(res.body.data[0].newResult).toBe('WHITE_WINS');
    });

    it('una partida sin cambios devuelve una lista vacía', async () => {
      const { games } = await setupRound();
      const { token } = await sessionWithRole(app);

      const res = await request(app).get(`/api/v1/partidas/${games[0]!.id}/historial-resultados`).set(...bearer(token)).expect(200);

      expect(res.body).toMatchObject({ data: [], meta: { total: 0 } });
    });

    it('422 con page=0 o limit fuera de rango', async () => {
      const { games } = await setupRound();
      const { token } = await sessionWithRole(app);
      for (const query of ['page=0', 'limit=0', 'limit=101', 'page=abc']) {
        await request(app)
          .get(`/api/v1/partidas/${games[0]!.id}/historial-resultados?${query}`)
          .set(...bearer(token))
          .expect(422);
      }
    });

    it('404 con un id inexistente, mal formado o de una partida dada de baja', async () => {
      const { games } = await setupRound();
      const { token } = await sessionWithRole(app);
      await prisma.game.update({ where: { id: games[0]!.id }, data: { isActive: false } });

      await request(app).get(`/api/v1/partidas/${randomUUID()}/historial-resultados`).set(...bearer(token)).expect(404);
      await request(app).get('/api/v1/partidas/xyz/historial-resultados').set(...bearer(token)).expect(404);
      await request(app).get(`/api/v1/partidas/${games[0]!.id}/historial-resultados`).set(...bearer(token)).expect(404);
    });
  });

  it('GET /partidas/:id devuelve la versión', async () => {
    const { games } = await setupRound();
    const { token } = await sessionWithRole(app, 'ARBITER');

    const before = await request(app).get(`/api/v1/partidas/${games[0]!.id}`).set(...bearer(token)).expect(200);
    await put(token, games[0]!.id, { result: '1-0' }).expect(200);
    const after = await request(app).get(`/api/v1/partidas/${games[0]!.id}`).set(...bearer(token)).expect(200);

    expect(before.body.version).toBe(1);
    expect(after.body).toMatchObject({ version: 2, result: 'WHITE_WINS' });
  });
});
