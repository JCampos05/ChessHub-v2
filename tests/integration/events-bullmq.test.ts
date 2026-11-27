import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BullDomainEventQueue } from '../../src/lib/adapters/queue-bullmq.js';
import { processEvent } from '../../src/modules/events/event.consumer.js';
import { prisma, resetDb } from '../helpers/db.js';
import { setupRound } from '../helpers/results.js';

const REDIS_URL = process.env['TEST_REDIS_URL'];

describe.skipIf(!REDIS_URL)('cola de eventos con BullMQ y Redis real (RF24, RNF06, ADR-016)', () => {
  let queue: BullDomainEventQueue;

  beforeEach(async () => {
    await resetDb();
    // Nombre propio por prueba: no se mezcla con la cola real ni con otras ejecuciones
    queue = new BullDomainEventQueue({
      redisUrl: REDIS_URL!,
      attempts: 2,
      backoffMs: 20,
      queueName: `domain-events-test-${randomUUID()}`,
    });
  });
  afterEach(async () => {
    await queue.purge();
    await queue.close();
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('un evento se encola y se consume recalculando el resumen y marcándolo procesado', async () => {
    const { tournament } = await setupRound({ tables: 2 });
    const event = await prisma.domainEvent.create({
      data: {
        type: 'tournament.updated',
        aggregateType: 'tournament',
        aggregateId: tournament.id,
        payload: { tournamentId: tournament.id, action: 'UPDATE' },
      },
    });

    await queue.startConsumer((job) => processEvent(job.eventId));
    await queue.enqueue({ eventId: event.id });

    await vi.waitFor(
      async () => expect((await prisma.domainEvent.findUniqueOrThrow({ where: { id: event.id } })).processedAt).not.toBeNull(),
      { timeout: 5_000 },
    );
    expect(await prisma.tournamentSummary.findUniqueOrThrow({ where: { tournamentId: tournament.id } })).toMatchObject({
      gamesPending: 2,
    });
  });

  it('un fallo se reintenta con espera y el trabajo termina', async () => {
    const handler = vi.fn().mockRejectedValueOnce(new Error('aún no visible')).mockResolvedValue(undefined);

    await queue.startConsumer(handler);
    await queue.enqueue({ eventId: randomUUID() });

    await vi.waitFor(() => expect(handler).toHaveBeenCalledTimes(2), { timeout: 5_000 });
    expect(await queue.failed()).toEqual([]);
  });

  it('un trabajo agotado queda en la lista de fallidos', async () => {
    const payload = { eventId: randomUUID() };
    const handler = vi.fn().mockRejectedValue(new Error('siempre falla'));

    await queue.startConsumer(handler);
    await queue.enqueue(payload);

    await vi.waitFor(async () => expect(await queue.failed()).toHaveLength(1), { timeout: 5_000 });
    expect((await queue.failed())[0]).toMatchObject({ job: payload, attempts: 2, error: 'siempre falla' });
    expect(handler).toHaveBeenCalledTimes(2);
  });

  it('encolar dos veces el mismo evento lo procesa una sola vez (jobId = id del evento)', async () => {
    const payload = { eventId: randomUUID() };
    const handler = vi.fn().mockResolvedValue(undefined);

    await queue.startConsumer(handler);
    await queue.enqueue(payload);
    await queue.enqueue(payload);

    await vi.waitFor(() => expect(handler).toHaveBeenCalledTimes(1), { timeout: 5_000 });
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(handler).toHaveBeenCalledTimes(1);
  });
});
