import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { bearer, grantScopedRole, sessionWithRole } from '../helpers/auth.js';
import { prisma, resetDb } from '../helpers/db.js';
import { setupRound } from '../helpers/results.js';

const app = createApp();

const pending = (token: string, query = '') =>
  request(app)
    .get(`/api/v1/partidas/pendientes${query}`)
    .set(...bearer(token));

const idsOf = (body: { data: { id: string }[] }) => body.data.map((game) => game.id).sort();

describe('partidas pendientes por ámbito (RF-RES-01, RN-15, AC-09)', () => {
  beforeEach(resetDb);
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('401 sin token y 422 con page=0, limit fuera de rango o torneo inválido', async () => {
    await request(app).get('/api/v1/partidas/pendientes').expect(401);
    const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');
    for (const query of ['?page=0', '?limit=0', '?limit=101', '?tournamentId=abc']) {
      await pending(token, query).expect(422);
    }
  });

  it('[AC-09] cada árbitro ve solo las partidas de su torneo', async () => {
    const a = await setupRound({ tables: 2 });
    const b = await setupRound({ tables: 3 });
    const [arbiterA, arbiterB] = [await sessionWithRole(app), await sessionWithRole(app)];
    await grantScopedRole(arbiterA.user.id, 'ARBITER', 'TOURNAMENT', a.tournament.id);
    await grantScopedRole(arbiterB.user.id, 'ARBITER', 'TOURNAMENT', b.tournament.id);

    const forA = await pending(arbiterA.token).expect(200);
    const forB = await pending(arbiterB.token).expect(200);

    expect(idsOf(forA.body)).toEqual(a.games.map((game) => game.id).sort());
    expect(idsOf(forB.body)).toEqual(b.games.map((game) => game.id).sort());
    expect(forA.body.meta).toMatchObject({ total: 2 });
  });

  it('[AC-09] quien tiene ámbito en dos torneos ve los dos', async () => {
    const a = await setupRound();
    const b = await setupRound();
    await setupRound();
    const { token, user } = await sessionWithRole(app);
    await grantScopedRole(user.id, 'ARBITER', 'TOURNAMENT', a.tournament.id);
    await grantScopedRole(user.id, 'CHIEF_ARBITER', 'TOURNAMENT', b.tournament.id);

    const res = await pending(token).expect(200);

    expect(idsOf(res.body)).toEqual([a.games[0]!.id, b.games[0]!.id].sort());
  });

  it('[AC-09] un rol federativo ve las partidas de todos los torneos', async () => {
    const a = await setupRound({ tables: 2 });
    const b = await setupRound({ tables: 2 });
    const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');

    const res = await pending(token).expect(200);

    expect(res.body.meta.total).toBe(4);
    expect(idsOf(res.body)).toEqual([...a.games, ...b.games].map((game) => game.id).sort());
  });

  it('[AC-09] sin game:manage en ningún ámbito la lista es vacía con 200', async () => {
    await setupRound();
    for (const role of [undefined, 'PLAYER', 'TREASURER']) {
      const { token } = await sessionWithRole(app, role);
      const res = await pending(token).expect(200);
      expect(res.body).toMatchObject({ data: [], meta: { total: 0, page: 1 } });
    }
  });

  it('un rol sin ámbito de torneo ve solo los torneos que creó', async () => {
    const { token, user } = await sessionWithRole(app);
    const own = await setupRound({ createdById: user.id });
    await setupRound();
    await grantScopedRole(user.id, 'STATE_ADMIN', 'STATE', randomUUID());

    const res = await pending(token).expect(200);

    expect(idsOf(res.body)).toEqual([own.games[0]!.id]);
  });

  it('no muestra partidas con resultado, de rondas pendientes o terminadas, ni de torneos cancelados o dados de baja', async () => {
    const live = await setupRound({ tables: 2 });
    await setupRound({ roundStatus: 'PENDING', tournamentStatus: 'IN_PROGRESS' });
    await setupRound({ roundStatus: 'FINISHED', tournamentStatus: 'IN_PROGRESS' });
    await setupRound({ tournamentStatus: 'CANCELLED' });
    await setupRound({ tournament: { isActive: false } });
    const inactive = await setupRound();
    await prisma.game.update({ where: { id: inactive.games[0]!.id }, data: { isActive: false } });
    await prisma.game.update({ where: { id: live.games[0]!.id }, data: { result: 'WHITE_WINS' } });
    const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');

    const res = await pending(token).expect(200);

    expect(idsOf(res.body)).toEqual([live.games[1]!.id]);
  });

  it('filtra por torneo, pagina y responde con el alias en inglés', async () => {
    const a = await setupRound({ tables: 3 });
    await setupRound({ tables: 2 });
    const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');

    const filtered = await pending(token, `?tournamentId=${a.tournament.id}`).expect(200);
    const paged = await pending(token, '?limit=2&page=3').expect(200);
    const alias = await request(app).get('/api/v1/games/pending?limit=1').set(...bearer(token)).expect(200);

    expect(filtered.body.meta.total).toBe(3);
    expect(paged.body.meta).toMatchObject({ page: 3, limit: 2, total: 5, totalPages: 3 });
    expect(paged.body.data).toHaveLength(1);
    expect(alias.body.data).toHaveLength(1);
    expect(alias.body.data[0]).toMatchObject({ result: 'PENDING', version: 1 });
  });

  it('GET /partidas/:id sigue funcionando y devuelve la versión', async () => {
    const { games } = await setupRound();
    const { token } = await sessionWithRole(app);

    const res = await request(app).get(`/api/v1/partidas/${games[0]!.id}`).set(...bearer(token)).expect(200);

    expect(res.body).toMatchObject({ id: games[0]!.id, version: 1 });
  });
});
