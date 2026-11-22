import { logger } from './lib/logger.js';
import { prisma } from './lib/prisma.js';
import { closeDomainEventQueue, closeNotificationQueue } from './lib/queue.js';
import { closeRedis } from './lib/redis.js';
import { startEventConsumer } from './modules/events/event.consumer.js';
import { startEventSweeper } from './modules/events/event.sweeper.js';
import { startNotificationConsumer } from './modules/notifications/notification.consumer.js';

// Proceso independiente que consume la cola de notificaciones y la de eventos de dominio, y barre los eventos pendientes (pnpm worker)
await startNotificationConsumer();
await startEventConsumer();
const sweeper = startEventSweeper();
logger.info('Trabajador en marcha');

let closing = false;

// Cierre ordenado: detiene el barrido, deja de consumir, espera el trabajo en curso y cierra Redis y Prisma
async function shutdown(signal: string): Promise<void> {
  if (closing) return;
  closing = true;
  logger.info({ signal }, 'Cerrando el trabajador');

  const forced = setTimeout(() => {
    logger.error('Cierre forzado por tiempo de espera');
    process.exit(1);
  }, 10_000);
  forced.unref();

  await sweeper.stop();
  await closeNotificationQueue();
  await closeDomainEventQueue();
  await closeRedis();
  await prisma.$disconnect();
  process.exit(0);
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
