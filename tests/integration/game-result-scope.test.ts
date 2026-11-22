import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { bearer, grantScopedRole, sessionWithRole } from '../helpers/auth.js';
import { prisma, resetDb } from '../helpers/db.js';
import { setupRound } from '../helpers/results.js';

const app = createApp();

const record = (token: string, gameId: string, result = '1-0') =>
  request(app)
    .put(`/api/v1/partidas/${gameId}/resultado`)
    .set(...bearer(token))
    .send({ result });
const pending = (token: string, query = '') =>
  request(app).get(`/api/v1/partidas/pendientes${query}`).set(...bearer(token));

const stored = (gameId: string) => prisma.game.findUniqueOrThrow({ where: { id: gameId } });
const traces = async () => ({
  history: await prisma.gameResultHistory.count(),
  audit: await prisma.auditLog.count(),
  events: await prisma.domainEvent.count(),
});

describe('aislamiento de ámbito de resultados, bitácora y eventos (RN-09, AC-02, AC-14, AC-19)', () => {
  beforeEach(resetDb);
  afterAll(async () => {
    await prisma.$disconnect();
  });

  describe('registro del resultado', () => {
    it('[AC-02] un árbitro del torneo A recibe 403 OUT_OF_SCOPE en el torneo B y la partida no cambia', async () => {
      const a = await setupRound();
      const b = await setupRound();
      const { token, user } = await sessionWithRole(app);
      await grantScopedRole(user.id, 'ARBITER', 'TOURNAMENT', a.tournament.id);

      const res = await record(token, b.games[0]!.id).expect(403);

      expect(res.body.code).toBe('OUT_OF_SCOPE');
      expect(await stored(b.games[0]!.id)).toMatchObject({ result: 'PENDING', version: 1 });
      expect(await traces()).toEqual({ history: 0, audit: 0, events: 0 });
      await record(token, a.games[0]!.id).expect(200);
    });

    it('un usuario sin rol recibe 403 FORBIDDEN y la partida no cambia', async () => {
      const { games } = await setupRound();
      const { token } = await sessionWithRole(app);

      const res = await record(token, games[0]!.id).expect(403);

      expect(res.body.code).toBe('FORBIDDEN');
      expect((await stored(games[0]!.id)).result).toBe('PENDING');
      expect(await traces()).toEqual({ history: 0, audit: 0, events: 0 });
    });

    it('el propietario del torneo con rol ORGANIZER puede registrar; con otro organizador recibe 403 OUT_OF_SCOPE', async () => {
      const owner = await sessionWithRole(app);
      const stranger = await sessionWithRole(app);
      const own = await setupRound({ createdById: owner.user.id });
      const foreign = await setupRound();
      await grantScopedRole(owner.user.id, 'ORGANIZER', 'TOURNAMENT', foreign.tournament.id);
      await grantScopedRole(stranger.user.id, 'ORGANIZER', 'TOURNAMENT', foreign.tournament.id);

      await record(owner.token, own.games[0]!.id).expect(200);
      const denied = await record(stranger.token, own.games[0]!.id, '0-1').expect(403);

      expect(denied.body.code).toBe('OUT_OF_SCOPE');
      expect((await stored(own.games[0]!.id)).result).toBe('WHITE_WINS');
    });
  });

  describe('partidas pendientes', () => {
    it('un árbitro de un torneo solo ve las partidas de ese torneo', async () => {
      const a = await setupRound({ tables: 2 });
      const b = await setupRound({ tables: 3 });
      const { token, user } = await sessionWithRole(app);
      await grantScopedRole(user.id, 'ARBITER', 'TOURNAMENT', a.tournament.id);

      const res = await pending(token).expect(200);

      expect(res.body.data.map((game: { id: string }) => game.id).sort()).toEqual(a.games.map((game) => game.id).sort());
      expect(res.body.data.some((game: { tournamentId: string }) => game.tournamentId === b.tournament.id)).toBe(false);
    });

    it('pedir el torneo ajeno con el filtro no filtra nada', async () => {
      const a = await setupRound();
      const b = await setupRound();
      const { token, user } = await sessionWithRole(app);
      await grantScopedRole(user.id, 'ARBITER', 'TOURNAMENT', a.tournament.id);

      const res = await pending(token, `?tournamentId=${b.tournament.id}`).expect(200);

      expect(res.body.data).toEqual([]);
      expect(res.body.meta.total).toBe(0);
    });

    it('un organizador ve las de los torneos que creó y no las de otros; un jugador sin rol, ninguna', async () => {
      const organizer = await sessionWithRole(app);
      const own = await setupRound({ createdById: organizer.user.id, tables: 2 });
      await setupRound({ tables: 2 });
      await grantScopedRole(organizer.user.id, 'ORGANIZER', 'TOURNAMENT', own.tournament.id);
      const player = await sessionWithRole(app, 'PLAYER');

      const mine = await pending(organizer.token).expect(200);
      const none = await pending(player.token).expect(200);

      expect(mine.body.data.map((game: { id: string }) => game.id).sort()).toEqual(own.games.map((game) => game.id).sort());
      expect(none.body.data).toEqual([]);
    });

    it('la federación ve las de todos los torneos', async () => {
      await setupRound({ tables: 2 });
      await setupRound({ tables: 1 });
      const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');

      const res = await pending(token).expect(200);

      expect(res.body.meta.total).toBe(3);
    });
  });

  describe('bitácora y eventos solo para la federación (AC-14, AC-19)', () => {
    it.each([['ORGANIZER'], ['PLAYER'], ['ARBITER'], ['STATE_ADMIN']])(
      'un usuario con rol %s recibe 403 en /audit-logs y en /eventos',
      async (role) => {
        const { token } = await sessionWithRole(app, role);

        await request(app).get('/api/v1/audit-logs').set(...bearer(token)).expect(403);
        await request(app).get('/api/v1/eventos').set(...bearer(token)).expect(403);
        await request(app).get('/api/v1/events').set(...bearer(token)).expect(403);
      },
    );

    it('un organizador con ámbito de torneo, aunque sea propietario, recibe 403 OUT_OF_SCOPE', async () => {
      const organizer = await sessionWithRole(app);
      const own = await setupRound({ createdById: organizer.user.id });
      await grantScopedRole(organizer.user.id, 'FEDERATION_ADMIN', 'TOURNAMENT', own.tournament.id);

      const logs = await request(app).get('/api/v1/audit-logs').set(...bearer(organizer.token)).expect(403);
      const events = await request(app).get('/api/v1/eventos').set(...bearer(organizer.token)).expect(403);

      expect(logs.body.code).toBe('OUT_OF_SCOPE');
      expect(events.body.code).toBe('OUT_OF_SCOPE');
    });

    it('sin token responden 401 y con el rol de federación 200', async () => {
      const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');

      await request(app).get('/api/v1/audit-logs').expect(401);
      await request(app).get('/api/v1/eventos').expect(401);
      await request(app).get('/api/v1/audit-logs').set(...bearer(token)).expect(200);
      await request(app).get('/api/v1/eventos').set(...bearer(token)).expect(200);
    });
  });
});
