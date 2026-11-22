import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app.js';
import { getNotificationQueue } from '../../src/lib/queue.js';
import { bearer, sessionWithRole } from '../helpers/auth.js';
import { prisma, resetDb } from '../helpers/db.js';
import { enrollPlayers, finishRoundGames, makeTournamentWithCategory } from '../helpers/registrations.js';

const app = createApp();

type Status = 'REGISTRATION_OPEN' | 'REGISTRATION_CLOSED' | 'IN_PROGRESS' | 'ROUND_IN_PROGRESS';

describe('bitácora y eventos del cambio de estado (RF25, RN-18, AC-10, AC-15)', () => {
  beforeEach(resetDb);
  afterAll(async () => {
    await prisma.$disconnect();
  });

  const setState = (token: string, tournamentId: string, estado: string, motivo?: string) =>
    request(app)
      .patch(`/api/v1/torneos/${tournamentId}/estado`)
      .set(...bearer(token))
      .send({ estado, ...(motivo === undefined ? {} : { motivo }) });
  const generate = (token: string, tournamentId: string) =>
    request(app).post(`/api/v1/torneos/${tournamentId}/rondas/generar`).set(...bearer(token)).send({});

  async function tournamentIn(status: Status, players = 4) {
    const { tournament, category } = await makeTournamentWithCategory({ status });
    if (players > 0) await enrollPlayers(tournament.id, category.id, players);
    return tournament;
  }
  const stateRows = () => prisma.auditLog.findMany({ where: { entityType: 'tournament', action: 'STATE_CHANGE' } });
  const stateEvents = () => prisma.domainEvent.findMany({ where: { type: 'tournament.state_changed' } });

  it('[RF25] una transición válida deja una fila con actor, estado antes y después, petición e IP, y un evento', async () => {
    const tournament = await tournamentIn('REGISTRATION_OPEN');
    const { token, user } = await sessionWithRole(app, 'FEDERATION_ADMIN');

    await setState(token, tournament.id, 'REGISTRATION_CLOSED', 'Cupo completo').expect(200);

    const rows = await stateRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      actorId: user.id,
      entityId: tournament.id,
      before: { status: 'REGISTRATION_OPEN' },
      after: { status: 'REGISTRATION_CLOSED', reason: 'Cupo completo' },
    });
    expect(rows[0]!.requestId).toBeTruthy();
    expect(rows[0]!.ipAddress).toBeTruthy();
    const events = await stateEvents();
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      aggregateType: 'tournament',
      aggregateId: tournament.id,
      actorId: user.id,
      payload: { tournamentId: tournament.id, from: 'REGISTRATION_OPEN', to: 'REGISTRATION_CLOSED' },
    });
  });

  it('al cerrar una ronda, la bitácora y el evento llevan closedRoundId', async () => {
    const tournament = await tournamentIn('IN_PROGRESS');
    const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');
    await generate(token, tournament.id).expect(201);
    await setState(token, tournament.id, 'ROUND_IN_PROGRESS').expect(200);
    await finishRoundGames(tournament.id, 1);
    const round = await prisma.round.findFirstOrThrow({ where: { tournamentId: tournament.id, number: 1 } });

    await setState(token, tournament.id, 'IN_PROGRESS').expect(200);

    const closing = (await stateRows()).find((row) => (row.after as { status: string }).status === 'IN_PROGRESS');
    expect(closing?.after).toMatchObject({ status: 'IN_PROGRESS', closedRoundId: round.id });
    const event = (await stateEvents()).find((row) => (row.payload as { to: string }).to === 'IN_PROGRESS');
    expect(event?.payload).toMatchObject({ closedRoundId: round.id });
  });

  it('una transición rechazada (422) no deja bitácora ni evento', async () => {
    const tournament = await tournamentIn('REGISTRATION_OPEN');
    const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');

    await setState(token, tournament.id, 'FINISHED').expect(422);

    expect(await stateRows()).toHaveLength(0);
    expect(await stateEvents()).toHaveLength(0);
  });

  it('[P-48] 503 por cola de notificaciones caída: el estado no cambia y no queda bitácora ni evento', async () => {
    const tournament = await tournamentIn('REGISTRATION_OPEN');
    const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');
    const enqueue = vi.spyOn(getNotificationQueue(), 'enqueue').mockRejectedValueOnce(new Error('redis caído'));

    try {
      await setState(token, tournament.id, 'REGISTRATION_CLOSED').expect(503);
    } finally {
      enqueue.mockRestore();
    }

    expect((await prisma.tournament.findUniqueOrThrow({ where: { id: tournament.id } })).status).toBe('REGISTRATION_OPEN');
    expect(await stateRows()).toHaveLength(0);
    expect(await stateEvents()).toHaveLength(0);
  });
});
