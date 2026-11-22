import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { bearer, sessionWithRole } from '../helpers/auth.js';
import { prisma, resetDb } from '../helpers/db.js';
import { makePlayer, makeRound, makeTournament } from '../helpers/factories.js';

const app = createApp();

describe('bitácora y eventos de emparejamientos manuales (RF25, RN-18, AC-10, AC-15)', () => {
  beforeEach(resetDb);
  afterAll(async () => {
    await prisma.$disconnect();
  });

  async function setup() {
    const tournament = await makeTournament();
    await makeRound(tournament.id, 1);
    const [a, b, c, d] = await Promise.all([makePlayer(), makePlayer(), makePlayer(), makePlayer()]);
    const { token, user } = await sessionWithRole(app, 'FEDERATION_ADMIN');
    return { tournament, a, b, c, d, token, user };
  }
  const create = (token: string, body: object) =>
    request(app).post('/api/v1/emparejamientos').set(...bearer(token)).send(body);
  const rows = (action?: 'CREATE' | 'UPDATE' | 'DELETE_LOGICAL') =>
    prisma.auditLog.findMany({ where: { entityType: 'pairing', ...(action ? { action } : {}) } });
  const structure = () => prisma.domainEvent.findMany({ where: { type: 'tournament.structure_changed' } });
  const totals = async () => ({ audit: await prisma.auditLog.count(), events: await prisma.domainEvent.count() });

  it('[RF25] alta, edición y baja dejan una fila y un evento cada una; la baja repetida no deja más', async () => {
    const { tournament, a, b, token, user } = await setup();

    const res = await create(token, {
      tournamentId: tournament.id,
      roundNumber: 1,
      board: 1,
      whitePlayerId: a.id,
      blackPlayerId: b.id,
    }).expect(201);
    await request(app).patch(`/api/v1/emparejamientos/${res.body.id}`).set(...bearer(token)).send({ board: 4 }).expect(200);
    await request(app).delete(`/api/v1/emparejamientos/${res.body.id}`).set(...bearer(token)).expect(200);
    await request(app).delete(`/api/v1/emparejamientos/${res.body.id}`).set(...bearer(token)).expect(200);

    const [created] = await rows('CREATE');
    expect(created).toMatchObject({
      actorId: user.id,
      entityId: res.body.id,
      before: null,
      after: { board: 1, whitePlayerId: a.id, blackPlayerId: b.id, origin: 'MANUAL' },
    });
    expect((await rows('UPDATE'))[0]).toMatchObject({ before: { board: 1 }, after: { board: 4 } });
    const removed = await rows('DELETE_LOGICAL');
    expect(removed).toHaveLength(1);
    expect(removed[0]).toMatchObject({ before: { isActive: true }, after: { isActive: false } });
    expect((await structure()).map((e) => (e.payload as { action: string }).action)).toEqual(
      expect.arrayContaining(['CREATE', 'UPDATE', 'DELETE_LOGICAL']),
    );
    expect(await structure()).toHaveLength(3);
  });

  it('mesa ocupada y jugador ya emparejado (409) no dejan fila ni evento', async () => {
    const { tournament, a, b, c, d, token } = await setup();
    const slot = { tournamentId: tournament.id, roundNumber: 1 };
    await create(token, { ...slot, board: 1, whitePlayerId: a.id, blackPlayerId: b.id }).expect(201);
    const baseline = await totals();

    await create(token, { ...slot, board: 1, whitePlayerId: c.id, blackPlayerId: d.id }).expect(409);
    await create(token, { ...slot, board: 2, whitePlayerId: a.id, blackPlayerId: c.id }).expect(409);

    expect(await totals()).toEqual(baseline);
  });

  it('en una ronda iniciada no se escribe nada (409)', async () => {
    const { tournament, a, b, token } = await setup();
    await prisma.round.update({
      where: { tournamentId_number: { tournamentId: tournament.id, number: 1 } },
      data: { status: 'IN_PROGRESS', startedAt: new Date() },
    });

    await create(token, { tournamentId: tournament.id, roundNumber: 1, board: 1, whitePlayerId: a.id, blackPlayerId: b.id }).expect(409);

    expect(await totals()).toEqual({ audit: 0, events: 0 });
  });
});
