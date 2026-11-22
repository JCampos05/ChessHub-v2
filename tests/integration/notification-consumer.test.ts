import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeNotificationQueue, getNotificationQueue } from '../../src/lib/queue.js';
import { startNotificationConsumer } from '../../src/modules/notifications/notification.consumer.js';
import { prisma, resetDb } from '../helpers/db.js';
import { makeTournament } from '../helpers/factories.js';

// Correo encendido y remitente simulado: el consumidor real arma sus dependencias con el entorno
const mail = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock('../../src/config/env.js', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../src/config/env.js')>();
  return { ...original, env: { ...original.env, MAIL_ENABLED: true } };
});
vi.mock('../../src/lib/mail.js', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../src/lib/mail.js')>();
  return { ...original, getMailSender: () => mail };
});

describe('consumidor de notificaciones con correo encendido (RF22, RNF06, M-4)', () => {
  beforeEach(async () => {
    await resetDb();
    mail.send.mockReset();
  });
  afterEach(async () => {
    await closeNotificationQueue();
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });

  async function pendingChange() {
    const owner = await prisma.user.create({
      data: { email: 'creador-correo@prueba.test', passwordHash: 'x', fullName: 'Creador' },
    });
    const tournament = await makeTournament({ status: 'REGISTRATION_CLOSED', createdById: owner.id });
    const change = await prisma.stateChange.create({
      data: {
        entityType: 'TOURNAMENT',
        entityId: tournament.id,
        fromState: 'REGISTRATION_OPEN',
        toState: 'REGISTRATION_CLOSED',
        changedById: owner.id,
      },
    });
    return { owner, tournament, change };
  }

  it('crea la notificación y manda el correo al creador del torneo', async () => {
    const { owner, tournament, change } = await pendingChange();
    mail.send.mockResolvedValue(undefined);
    await startNotificationConsumer();

    await getNotificationQueue().enqueue({ changeId: change.id, tournamentId: tournament.id });

    await vi.waitFor(() => expect(mail.send).toHaveBeenCalledTimes(1), { timeout: 5_000 });
    expect(mail.send).toHaveBeenCalledWith(expect.objectContaining({ to: owner.email }));
    await vi.waitFor(async () => {
      const row = await prisma.notification.findFirstOrThrow({ where: { userId: owner.id } });
      expect(row.emailedAt).not.toBeNull();
    });
  });

  it('un fallo de correo se reintenta y no repite a quien ya lo recibió', async () => {
    const { owner, tournament, change } = await pendingChange();
    mail.send.mockRejectedValueOnce(new Error('SMTP caído')).mockResolvedValue(undefined);
    await startNotificationConsumer();

    await getNotificationQueue().enqueue({ changeId: change.id, tournamentId: tournament.id });

    await vi.waitFor(() => expect(mail.send).toHaveBeenCalledTimes(2), { timeout: 5_000 });
    await vi.waitFor(async () => {
      const row = await prisma.notification.findFirstOrThrow({ where: { userId: owner.id } });
      expect(row.emailedAt).not.toBeNull();
    });
    expect(await prisma.notification.count({ where: { userId: owner.id } })).toBe(1);
  });
});
