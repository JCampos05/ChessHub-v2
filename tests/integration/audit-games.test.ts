import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { bearer, sessionWithRole } from '../helpers/auth.js';
import { prisma, resetDb } from '../helpers/db.js';
import { makePlayer, makeRound, makeTournament } from '../helpers/factories.js';

const app = createApp();

describe('bitácora y eventos de partidas del CRUD (RF25, RN-18, AC-10, AC-15)', () => {
  beforeEach(resetDb);
  afterAll(async () => {
    await prisma.$disconnect();
  });

  async function setup() {
    const tournament = await makeTournament();
    await makeRound(tournament.id, 1);
    const [a, b] = await Promise.all([makePlayer(), makePlayer()]);
    const { token, user } = await sessionWithRole(app, 'FEDERATION_ADMIN');
    const body = { tournamentId: tournament.id, roundNumber: 1, whitePlayerId: a.id, blackPlayerId: b.id };
    return { tournament, body, token, user };
  }
  const rows = (action?: 'CREATE' | 'UPDATE' | 'DELETE_LOGICAL') =>
    prisma.auditLog.findMany({ where: { entityType: 'game', ...(action ? { action } : {}) } });
  const structure = () => prisma.domainEvent.findMany({ where: { type: 'tournament.structure_changed' } });
  const totals = async () => ({ audit: await prisma.auditLog.count(), events: await prisma.domainEvent.count() });

  it('[RF25] alta, edición y baja dejan una fila y un evento cada una, sin el PGN completo', async () => {
    const { body, token, user } = await setup();

    const res = await request(app).post('/api/v1/partidas').set(...bearer(token)).send(body).expect(201);
    await request(app)
      .patch(`/api/v1/partidas/${res.body.id}`)
      .set(...bearer(token))
      .send({ pgn: '1. e4 e5 2. Nf3 Nc6' })
      .expect(200);
    await request(app).delete(`/api/v1/partidas/${res.body.id}`).set(...bearer(token)).expect(200);
    await request(app).delete(`/api/v1/partidas/${res.body.id}`).set(...bearer(token)).expect(200);

    const [created] = await rows('CREATE');
    expect(created).toMatchObject({ actorId: user.id, entityId: res.body.id, before: null, after: { result: 'PENDING', hasPgn: false } });
    const [updated] = await rows('UPDATE');
    expect(updated).toMatchObject({ before: { hasPgn: false }, after: { hasPgn: true } });
    expect(await rows('DELETE_LOGICAL')).toHaveLength(1);
    expect(JSON.stringify(await rows())).not.toContain('Nf3');
    expect(await structure()).toHaveLength(3);
  });

  it('dar de baja una partida con resultado (409), un duplicado y un cuerpo inválido no dejan fila ni evento', async () => {
    const { tournament, body, token } = await setup();
    const withResult = await request(app).post('/api/v1/partidas').set(...bearer(token)).send(body).expect(201);
    await prisma.game.update({ where: { id: withResult.body.id }, data: { result: 'WHITE_WINS' } });
    const baseline = await totals();

    await request(app).delete(`/api/v1/partidas/${withResult.body.id}`).set(...bearer(token)).expect(409);
    await request(app).post('/api/v1/partidas').set(...bearer(token)).send({}).expect(400);
    await request(app)
      .post('/api/v1/partidas')
      .set(...bearer(token))
      .send({ ...body, blackPlayerId: body.whitePlayerId })
      .expect(400);
    await prisma.round.update({
      where: { tournamentId_number: { tournamentId: tournament.id, number: 1 } },
      data: { status: 'FINISHED', finishedAt: new Date() },
    });
    await request(app)
      .patch(`/api/v1/partidas/${withResult.body.id}`)
      .set(...bearer(token))
      .send({ pgn: '1. d4' })
      .expect(409);

    expect(await totals()).toEqual(baseline);
  });
});
