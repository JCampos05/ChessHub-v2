import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app.js';
import { env } from '../../src/config/env.js';
import type { Prisma } from '../../src/generated/prisma/client.js';
import { closeDomainEventQueue, getDomainEventQueue } from '../../src/lib/queue.js';
import { startEventConsumer } from '../../src/modules/events/event.consumer.js';
import { startEventSweeper, sweepOnce } from '../../src/modules/events/event.sweeper.js';
import { bearer, sessionWithRole } from '../helpers/auth.js';
import { prisma, resetDb } from '../helpers/db.js';
import { setupRound } from '../helpers/results.js';

const app = createApp();

function seedEvent(overrides: Partial<Prisma.DomainEventUncheckedCreateInput> = {}) {
  const tournamentId = randomUUID();
  return prisma.domainEvent.create({
    data: {
      type: 'tournament.updated',
      aggregateType: 'tournament',
      aggregateId: tournamentId,
      payload: { tournamentId, action: 'UPDATE' },
      occurredAt: new Date(Date.now() - 60_000),
      ...overrides,
    },
  });
}

describe('barrido de eventos pendientes (RF24, RNF04, AC-13, ADR-016)', () => {
  beforeEach(resetDb);
  afterEach(async () => {
    vi.restoreAllMocks();
    await closeDomainEventQueue();
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('[AC-13] con la cola caída el evento queda pendiente y el cambio se confirma; el barrido lo encola y se procesa una vez', async () => {
    const enqueue = vi.spyOn(getDomainEventQueue(), 'enqueue').mockRejectedValue(new Error('redis caído'));
    const { tournament, games } = await setupRound();
    const { token } = await sessionWithRole(app, 'ARBITER');

    await request(app).put(`/api/v1/partidas/${games[0]!.id}/resultado`).set(...bearer(token)).send({ result: '1-0' }).expect(200);

    const event = await prisma.domainEvent.findFirstOrThrow({ where: { type: 'game.result_recorded' } });
    expect(event.processedAt).toBeNull();
    expect((await prisma.game.findUniqueOrThrow({ where: { id: games[0]!.id } })).result).toBe('WHITE_WINS');
    expect(enqueue).toHaveBeenCalled();

    enqueue.mockRestore();
    await startEventConsumer();
    expect(await sweepOnce({ minAgeMs: 0 })).toBe(1);

    await vi.waitFor(async () => {
      expect((await prisma.domainEvent.findUniqueOrThrow({ where: { id: event.id } })).processedAt).not.toBeNull();
    }, { timeout: 5_000 });
    expect(await prisma.tournamentSummary.findUniqueOrThrow({ where: { tournamentId: tournament.id } })).toMatchObject({
      gamesPlayed: 1,
    });
    // Ya procesado: otro barrido no encuentra nada
    expect(await sweepOnce({ minAgeMs: 0 })).toBe(0);
  });

  it('un evento encolado dos veces (barrido y encolado normal) se procesa una sola vez', async () => {
    const { tournament } = await setupRound();
    const event = await seedEvent({ aggregateId: tournament.id, payload: { tournamentId: tournament.id } });
    await startEventConsumer();

    await getDomainEventQueue().enqueue({ eventId: event.id });
    await sweepOnce({ minAgeMs: 0 });
    await vi.waitFor(async () => {
      expect((await prisma.domainEvent.findUniqueOrThrow({ where: { id: event.id } })).processedAt).not.toBeNull();
    }, { timeout: 5_000 });
    const processedAt = (await prisma.domainEvent.findUniqueOrThrow({ where: { id: event.id } })).processedAt;
    await new Promise((resolve) => setTimeout(resolve, 100));

    expect((await prisma.domainEvent.findUniqueOrThrow({ where: { id: event.id } })).processedAt).toEqual(processedAt);
  });

  it('respeta el lote, el tope de intentos y la antigüedad mínima, del más antiguo al más reciente', async () => {
    const enqueue = vi.spyOn(getDomainEventQueue(), 'enqueue').mockResolvedValue(undefined);
    const oldest = await seedEvent({ occurredAt: new Date(Date.now() - 300_000) });
    const older = await seedEvent({ occurredAt: new Date(Date.now() - 200_000) });
    await seedEvent({ occurredAt: new Date(Date.now() - 100_000) });
    await seedEvent({ attempts: env.EVENT_ATTEMPTS });
    await seedEvent({ processedAt: new Date() });
    await seedEvent({ occurredAt: new Date() });

    const swept = await sweepOnce({ batch: 2, minAgeMs: 30_000 });

    expect(swept).toBe(2);
    expect(enqueue.mock.calls.map(([job]) => job.eventId)).toEqual([oldest.id, older.id]);

    enqueue.mockClear();
    expect(await sweepOnce({ batch: 100, minAgeMs: 30_000 })).toBe(3);
  });

  it('si la cola sigue caída el barrido se detiene sin lanzar error y reintenta en el siguiente', async () => {
    const enqueue = vi.spyOn(getDomainEventQueue(), 'enqueue').mockRejectedValue(new Error('redis caído'));
    await seedEvent();
    await seedEvent();

    await expect(sweepOnce({ minAgeMs: 0 })).resolves.toBe(0);

    expect(enqueue).toHaveBeenCalledTimes(1);
  });

  it('el temporizador barre periódicamente y stop() lo detiene sin dejar trabajo pendiente', async () => {
    const enqueue = vi.spyOn(getDomainEventQueue(), 'enqueue').mockResolvedValue(undefined);
    await seedEvent();
    const sweeper = startEventSweeper({ intervalMs: 20, minAgeMs: 0 });

    await vi.waitFor(() => expect(enqueue.mock.calls.length).toBeGreaterThanOrEqual(2), { timeout: 5_000 });
    await sweeper.stop();
    const callsAtStop = enqueue.mock.calls.length;
    await new Promise((resolve) => setTimeout(resolve, 150));

    expect(enqueue.mock.calls.length).toBe(callsAtStop);
  });
});
