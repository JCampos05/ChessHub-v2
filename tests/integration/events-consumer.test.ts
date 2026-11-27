import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app.js';
import type { Prisma } from '../../src/generated/prisma/client.js';
import { closeDomainEventQueue } from '../../src/lib/queue.js';
import { MemoryDomainEventQueue } from '../../src/lib/adapters/queue-memory.js';
import { processEvent, startEventConsumer } from '../../src/modules/events/event.consumer.js';
import { eventRepository } from '../../src/modules/events/event.repository.js';
import { bearer, sessionWithRole } from '../helpers/auth.js';
import { prisma, resetDb } from '../helpers/db.js';
import { makeTournament } from '../helpers/factories.js';
import { setupRound } from '../helpers/results.js';

const app = createApp();

function seedEvent(tournamentId: string, overrides: Partial<Prisma.DomainEventUncheckedCreateInput> = {}) {
  return prisma.domainEvent.create({
    data: {
      type: 'tournament.updated',
      aggregateType: 'tournament',
      aggregateId: tournamentId,
      payload: { tournamentId, action: 'UPDATE' },
      ...overrides,
    },
  });
}

describe('consumidor de eventos de dominio (RF24, RF26, AC-12, ADR-016, ADR-020)', () => {
  beforeEach(resetDb);
  afterEach(async () => {
    vi.restoreAllMocks();
    await closeDomainEventQueue();
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });

  const eventOf = (id: string) => prisma.domainEvent.findUniqueOrThrow({ where: { id } });

  describe('processEvent', () => {
    it('[AC-12] recalcula el resumen, marca processed_at y procesar dos veces deja el mismo resultado', async () => {
      const { tournament } = await setupRound({ tables: 2 });
      const event = await seedEvent(tournament.id);

      await processEvent(event.id);
      const first = await eventOf(event.id);
      const summary = await prisma.tournamentSummary.findUniqueOrThrow({ where: { tournamentId: tournament.id } });
      await processEvent(event.id);
      const second = await eventOf(event.id);

      expect(first.processedAt).not.toBeNull();
      expect(second.processedAt).toEqual(first.processedAt);
      expect(second.attempts).toBe(0);
      expect(summary).toMatchObject({ roundsGenerated: 1, gamesPending: 2, lastEventId: event.id });
      expect(await prisma.tournamentSummary.findUniqueOrThrow({ where: { tournamentId: tournament.id } })).toEqual(summary);
    });

    it('un evento inexistente se ignora sin error', async () => {
      await expect(processEvent(randomUUID())).resolves.toBeUndefined();
    });

    it('un evento de un torneo ausente o dado de baja se marca procesado sin error ni resumen', async () => {
      const inactive = await makeTournament({ isActive: false });
      const missing = await seedEvent(randomUUID());
      const removed = await seedEvent(inactive.id);

      await processEvent(missing.id);
      await processEvent(removed.id);

      expect((await eventOf(missing.id)).processedAt).not.toBeNull();
      expect((await eventOf(removed.id)).processedAt).not.toBeNull();
      expect(await prisma.tournamentSummary.count()).toBe(0);
    });

    it('un evento atrasado no corrompe el resumen ni retrocede la marca del último evento', async () => {
      const { tournament, games } = await setupRound({ tables: 2 });
      const early = await seedEvent(tournament.id, { occurredAt: new Date('2026-03-01T10:00:00Z') });
      const late = await seedEvent(tournament.id, { occurredAt: new Date('2026-03-02T10:00:00Z') });

      await processEvent(late.id);
      await prisma.game.update({ where: { id: games[0]!.id }, data: { result: 'WHITE_WINS' } });
      await processEvent(early.id);

      expect(await prisma.tournamentSummary.findUniqueOrThrow({ where: { tournamentId: tournament.id } })).toMatchObject({
        lastEventId: late.id,
        lastEventAt: late.occurredAt,
        gamesPlayed: 1,
        gamesPending: 1,
      });
    });

    it('un fallo suma un intento, guarda el error y se relanza sin marcar el evento', async () => {
      const { tournament } = await setupRound();
      const event = await seedEvent(tournament.id);
      vi.spyOn(eventRepository, 'markProcessed').mockRejectedValue(new Error('base no disponible'));

      await expect(processEvent(event.id)).rejects.toThrow('base no disponible');
      await expect(processEvent(event.id)).rejects.toThrow('base no disponible');

      expect(await eventOf(event.id)).toMatchObject({ processedAt: null, attempts: 2, lastError: 'base no disponible' });
    });
  });

  describe('con la cola', () => {
    // Cola en memoria sin esperas reales entre reintentos
    const instantQueue = (attempts: number) =>
      new MemoryDomainEventQueue({
        attempts,
        backoffMs: 1,
        schedule: (run) => {
          run();
          return () => undefined;
        },
      });

    it('un fallo reintenta y, agotado el tope, el evento queda pendiente con los intentos al máximo y visible en /eventos?processed=false', async () => {
      const { tournament } = await setupRound();
      const event = await seedEvent(tournament.id);
      vi.spyOn(eventRepository, 'markProcessed').mockRejectedValue(new Error('siempre falla'));
      const queue = instantQueue(3);
      await queue.startConsumer((job) => processEvent(job.eventId));

      await queue.enqueue({ eventId: event.id });
      await queue.drain();

      expect(await eventOf(event.id)).toMatchObject({ processedAt: null, attempts: 3, lastError: 'siempre falla' });
      expect(queue.failed()).toHaveLength(1);
      const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');
      const res = await request(app).get('/api/v1/eventos?processed=false').set(...bearer(token)).expect(200);
      expect(res.body.data).toEqual([expect.objectContaining({ id: event.id, attempts: 3, processedAt: null })]);
    });

    it('un fallo pasajero se recupera en el reintento y deja el evento procesado', async () => {
      const { tournament } = await setupRound();
      const event = await seedEvent(tournament.id);
      vi.spyOn(eventRepository, 'markProcessed').mockRejectedValueOnce(new Error('pasajero'));
      const queue = instantQueue(3);
      await queue.startConsumer((job) => processEvent(job.eventId));

      await queue.enqueue({ eventId: event.id });
      await queue.drain();

      expect(await eventOf(event.id)).toMatchObject({ attempts: 1, lastError: null });
      expect((await eventOf(event.id)).processedAt).not.toBeNull();
      expect(queue.failed()).toEqual([]);
    });

    it('[AC-20] con el consumidor en marcha, una operación del torneo actualiza el resumen sin esperas fijas', async () => {
      await startEventConsumer();
      const { tournament, games } = await setupRound({ tables: 2 });
      const { token } = await sessionWithRole(app, 'ARBITER');

      await request(app)
        .put(`/api/v1/partidas/${games[0]!.id}/resultado`)
        .set(...bearer(token))
        .send({ result: '1-0' })
        .expect(200);

      await vi.waitFor(
        async () => {
          const res = await request(app).get(`/api/v1/torneos/${tournament.id}/resumen`).set(...bearer(token)).expect(200);
          expect(res.body).toMatchObject({ gamesPlayed: 1, gamesPending: 1 });
        },
        { timeout: 5_000 },
      );
      const event = await prisma.domainEvent.findFirstOrThrow({ where: { type: 'game.result_recorded' } });
      await vi.waitFor(async () => expect((await eventOf(event.id)).processedAt).not.toBeNull(), { timeout: 5_000 });
    });
  });
});
