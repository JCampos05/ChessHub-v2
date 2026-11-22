import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getDomainEventQueue, getNotificationQueue } from '../../src/lib/queue.js';
import { startWorkers, stopWorkers } from '../../src/worker-runtime.js';
import { prisma, resetDb } from '../helpers/db.js';
import { makeTournament } from '../helpers/factories.js';
import { setupRound } from '../helpers/results.js';

describe('arranque y cierre de los trabajadores (RF24, RNF06, M-4)', () => {
  beforeEach(resetDb);
  afterEach(async () => {
    await stopWorkers();
    vi.restoreAllMocks();
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('con los trabajadores en marcha, un evento encolado se procesa y una notificación se crea', async () => {
    await startWorkers();
    const { tournament } = await setupRound({ tables: 2 });
    const event = await prisma.domainEvent.create({
      data: {
        type: 'tournament.updated',
        aggregateType: 'tournament',
        aggregateId: tournament.id,
        payload: { tournamentId: tournament.id, action: 'UPDATE' },
      },
    });
    const owner = await prisma.user.create({ data: { email: 'creador@prueba.test', passwordHash: 'x', fullName: 'Creador' } });
    const notified = await makeTournament({ status: 'REGISTRATION_CLOSED', createdById: owner.id });
    const change = await prisma.stateChange.create({
      data: {
        entityType: 'TOURNAMENT',
        entityId: notified.id,
        fromState: 'REGISTRATION_OPEN',
        toState: 'REGISTRATION_CLOSED',
        changedById: owner.id,
      },
    });

    await getDomainEventQueue().enqueue({ eventId: event.id });
    await getNotificationQueue().enqueue({ changeId: change.id, tournamentId: notified.id });

    await vi.waitFor(
      async () => {
        expect((await prisma.domainEvent.findUniqueOrThrow({ where: { id: event.id } })).processedAt).not.toBeNull();
        expect(await prisma.notification.count({ where: { userId: owner.id } })).toBe(1);
      },
      { timeout: 5_000 },
    );
  });

  it('el barrido recupera un evento que nunca se encoló', async () => {
    const { tournament } = await setupRound();
    const event = await prisma.domainEvent.create({
      data: { type: 'tournament.updated', aggregateType: 'tournament', aggregateId: tournament.id, payload: {} },
    });

    await startWorkers();

    await vi.waitFor(
      async () => expect((await prisma.domainEvent.findUniqueOrThrow({ where: { id: event.id } })).processedAt).not.toBeNull(),
      { timeout: 5_000 },
    );
  });

  it('arrancar dos veces no duplica el barrido', async () => {
    const setIntervalSpy = vi.spyOn(globalThis, 'setInterval');

    await startWorkers();
    await startWorkers();

    expect(setIntervalSpy).toHaveBeenCalledTimes(1);
  });

  it('al cerrar, el temporizador del barrido queda detenido y se puede volver a arrancar', async () => {
    const setIntervalSpy = vi.spyOn(globalThis, 'setInterval');
    const clearIntervalSpy = vi.spyOn(globalThis, 'clearInterval');

    await startWorkers();
    await stopWorkers();

    const created = setIntervalSpy.mock.results.map((result) => result.value);
    expect(created).toHaveLength(1);
    expect(clearIntervalSpy.mock.calls.map(([timer]) => timer)).toContain(created[0]);

    await startWorkers();
    expect(setIntervalSpy).toHaveBeenCalledTimes(2);
  });

  it('cerrar sin haber arrancado, o dos veces, no falla', async () => {
    await expect(stopWorkers()).resolves.toBeUndefined();
    await startWorkers();
    await stopWorkers();
    await expect(stopWorkers()).resolves.toBeUndefined();
  });
});
