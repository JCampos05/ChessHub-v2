import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeDomainEventQueue, getDomainEventQueue } from '../../src/lib/queue.js';
import { runWithRequestContext } from '../../src/lib/request-context.js';
import { runTracked } from '../../src/lib/unit-of-work.js';
import { queueUnavailable } from '../../src/shared/errors.js';
import { prisma, resetDb } from '../helpers/db.js';

// La cola se envuelve para poder simular que está caída en una prueba concreta
const queueHooks = vi.hoisted(() => ({ get: vi.fn(), original: undefined as unknown as () => unknown }));
vi.mock('../../src/lib/queue.js', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../src/lib/queue.js')>();
  queueHooks.original = original.getDomainEventQueue;
  queueHooks.get.mockImplementation(original.getDomainEventQueue);
  return { ...original, getDomainEventQueue: queueHooks.get };
});

const tournamentData = { name: 'Abierto de prueba', startDate: new Date('2026-12-01'), endDate: new Date('2026-12-02') };

describe('unidad de trabajo atómica (RF24, RF25, ADR-018, ADR-019)', () => {
  beforeEach(resetDb);
  afterEach(async () => {
    // Un doble de «una sola vez» que no se consumió no debe pasar a la prueba siguiente
    queueHooks.get.mockReset();
    queueHooks.get.mockImplementation(queueHooks.original);
    await closeDomainEventQueue();
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });

  const counts = async () => ({
    tournaments: await prisma.tournament.count(),
    audits: await prisma.auditLog.count(),
    events: await prisma.domainEvent.count(),
  });

  it('[RF25] el cambio, la bitácora y el evento se confirman juntos', async () => {
    const actor = await prisma.user.create({ data: { email: 'actor@prueba.local', passwordHash: 'x' } });

    const tournament = await runWithRequestContext({ requestId: 'req-77', ip: '10.1.2.3', actorId: actor.id }, () =>
      runTracked({}, async ({ tx, audit, emit }) => {
        const created = await tx.tournament.create({ data: tournamentData });
        await audit({ action: 'CREATE', entityType: 'tournament', entityId: created.id, after: { name: created.name } });
        await emit({
          type: 'tournament.updated',
          aggregateId: created.id,
          data: { tournamentId: created.id, action: 'CREATE', phone: '6671234567' },
        });
        return created;
      }),
    );

    expect(await counts()).toEqual({ tournaments: 1, audits: 1, events: 1 });
    const audit = await prisma.auditLog.findFirstOrThrow();
    expect(audit).toMatchObject({
      actorId: actor.id,
      action: 'CREATE',
      entityType: 'tournament',
      entityId: tournament.id,
      requestId: 'req-77',
      ipAddress: '10.1.2.3',
      before: null,
      after: { name: 'Abierto de prueba' },
    });
    const event = await prisma.domainEvent.findFirstOrThrow();
    expect(event).toMatchObject({
      type: 'tournament.updated',
      aggregateType: 'tournament',
      aggregateId: tournament.id,
      actorId: actor.id,
      processedAt: null,
      attempts: 0,
    });
    expect(event.payload).toEqual({ tournamentId: tournament.id, action: 'CREATE' });
  });

  it('[RNF09] sin contexto de petición se guardan petición e IP nulos y no falla', async () => {
    await runTracked({}, async ({ tx, audit }) => {
      const created = await tx.tournament.create({ data: tournamentData });
      await audit({ action: 'CREATE', entityType: 'tournament', entityId: created.id });
    });

    const audit = await prisma.auditLog.findFirstOrThrow();
    expect(audit).toMatchObject({ actorId: null, requestId: null, ipAddress: null });
  });

  it('[RF25] el actor indicado en las opciones prevalece sobre el del contexto', async () => {
    const [fromContext, fromOptions] = [
      await prisma.user.create({ data: { email: 'contexto@prueba.local', passwordHash: 'x' } }),
      await prisma.user.create({ data: { email: 'opciones@prueba.local', passwordHash: 'x' } }),
    ];

    await runWithRequestContext({ actorId: fromContext.id }, () =>
      runTracked({ actorId: fromOptions.id }, ({ audit }) =>
        audit({ action: 'UPDATE', entityType: 'round', entityId: randomUUID() }),
      ),
    );

    expect((await prisma.auditLog.findFirstOrThrow()).actorId).toBe(fromOptions.id);
  });

  it('[RNF09] la IP se recorta a 45 caracteres', async () => {
    await runWithRequestContext({ ip: 'x'.repeat(80) }, () =>
      runTracked({}, ({ audit }) => audit({ action: 'UPDATE', entityType: 'round', entityId: randomUUID() })),
    );

    expect((await prisma.auditLog.findFirstOrThrow()).ipAddress).toHaveLength(45);
  });

  it('[RF24] con el candado del torneo, el evento se estampa después de tomarlo', async () => {
    const tournament = await prisma.tournament.create({ data: tournamentData });
    const before = new Date();

    await runTracked({ lockTournamentId: tournament.id }, ({ emit }) =>
      emit({ type: 'tournament.updated', aggregateId: tournament.id, data: { tournamentId: tournament.id } }),
    );

    const [event, locked] = [
      await prisma.domainEvent.findFirstOrThrow(),
      await prisma.tournament.findUniqueOrThrow({ where: { id: tournament.id } }),
    ];
    expect(locked.updatedAt.getTime()).toBeGreaterThanOrEqual(before.getTime());
    expect(event.occurredAt.getTime()).toBeGreaterThanOrEqual(locked.updatedAt.getTime());
  });

  describe('reversión (AC-11, AC-16)', () => {
    it('[ADR-018] si el trabajo lanza, no queda nada de los tres', async () => {
      await expect(
        runTracked({}, async ({ tx, audit, emit }) => {
          const created = await tx.tournament.create({ data: tournamentData });
          await audit({ action: 'CREATE', entityType: 'tournament', entityId: created.id });
          await emit({ type: 'tournament.updated', aggregateId: created.id, data: { tournamentId: created.id } });
          throw new Error('falla después de todo');
        }),
      ).rejects.toThrow('falla después de todo');

      expect(await counts()).toEqual({ tournaments: 0, audits: 0, events: 0 });
    });

    it('[ADR-018] si la bitácora falla, el cambio y el evento se revierten', async () => {
      await expect(
        runTracked({}, async ({ tx, emit, audit }) => {
          const created = await tx.tournament.create({ data: tournamentData });
          await emit({ type: 'tournament.updated', aggregateId: created.id, data: { tournamentId: created.id } });
          await audit({ action: 'BORRAR' as never, entityType: 'tournament', entityId: created.id });
        }),
      ).rejects.toThrow();

      expect(await counts()).toEqual({ tournaments: 0, audits: 0, events: 0 });
    });

    it('[ADR-018] si el evento falla, el cambio y la bitácora se revierten', async () => {
      await expect(
        runTracked({}, async ({ tx, audit, emit }) => {
          const created = await tx.tournament.create({ data: tournamentData });
          await audit({ action: 'CREATE', entityType: 'tournament', entityId: created.id });
          await emit({ type: 'tournament.updated', aggregateId: 'no-es-uuid', data: {} });
        }),
      ).rejects.toThrow();

      expect(await counts()).toEqual({ tournaments: 0, audits: 0, events: 0 });
    });

    it('[ADR-018] un tipo de evento desconocido también revierte todo', async () => {
      await expect(
        runTracked({}, async ({ tx, emit }) => {
          await tx.tournament.create({ data: tournamentData });
          await emit({ type: 'otro.evento' as never, aggregateId: randomUUID(), data: {} });
        }),
      ).rejects.toThrow(/desconocido/);

      expect(await counts()).toEqual({ tournaments: 0, audits: 0, events: 0 });
    });

    it('[ADR-018] un actor inexistente hace fallar la operación completa', async () => {
      await expect(
        runTracked({ actorId: randomUUID() }, async ({ tx, audit }) => {
          const created = await tx.tournament.create({ data: tournamentData });
          await audit({ action: 'CREATE', entityType: 'tournament', entityId: created.id });
        }),
      ).rejects.toThrow();

      expect(await counts()).toEqual({ tournaments: 0, audits: 0, events: 0 });
    });

    it('[ADR-018] un fallo no encola ningún evento', async () => {
      const enqueue = vi.fn();
      queueHooks.get.mockImplementationOnce(() => ({ enqueue }));

      await expect(
        runTracked({}, async ({ emit }) => {
          await emit({ type: 'tournament.updated', aggregateId: randomUUID(), data: {} });
          throw new Error('falla');
        }),
      ).rejects.toThrow('falla');

      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(enqueue).not.toHaveBeenCalled();
    });
  });

  describe('cola de eventos (AC-13, AC-15)', () => {
    it('[RF24] tras el commit encola un trabajo por evento con su id', async () => {
      const received: string[] = [];
      await getDomainEventQueue().startConsumer(async ({ eventId }) => {
        received.push(eventId);
      });

      await runTracked({}, async ({ emit }) => {
        await emit({ type: 'tournament.updated', aggregateId: randomUUID(), data: {} });
        await emit({ type: 'tournament.structure_changed', aggregateId: randomUUID(), data: {} });
      });

      const events = await prisma.domainEvent.findMany();
      await vi.waitFor(() => expect(received.sort()).toEqual(events.map((event) => event.id).sort()));
    });

    it('[RF24] con la cola caída la operación termina bien y el evento queda pendiente', async () => {
      queueHooks.get.mockImplementationOnce(() => ({ enqueue: () => Promise.reject(queueUnavailable()) }));

      await runTracked({}, async ({ tx, audit, emit }) => {
        const created = await tx.tournament.create({ data: tournamentData });
        await audit({ action: 'CREATE', entityType: 'tournament', entityId: created.id });
        await emit({ type: 'tournament.updated', aggregateId: created.id, data: { tournamentId: created.id } });
      });

      expect(await counts()).toEqual({ tournaments: 1, audits: 1, events: 1 });
      expect((await prisma.domainEvent.findFirstOrThrow()).processedAt).toBeNull();
    });

    it('[RF24] si obtener la cola lanza, la operación también termina bien', async () => {
      queueHooks.get.mockImplementationOnce(() => {
        throw new Error('sin cola');
      });

      await expect(
        runTracked({}, ({ emit }) => emit({ type: 'tournament.updated', aggregateId: randomUUID(), data: {} })),
      ).resolves.toBeUndefined();

      expect(await prisma.domainEvent.count()).toBe(1);
    });
  });
});
