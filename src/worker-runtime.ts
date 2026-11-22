import { logger } from './lib/logger.js';
import { closeDomainEventQueue, closeNotificationQueue } from './lib/queue.js';
import { startEventConsumer } from './modules/events/event.consumer.js';
import { startEventSweeper, type EventSweeper } from './modules/events/event.sweeper.js';
import { startNotificationConsumer } from './modules/notifications/notification.consumer.js';

let sweeper: EventSweeper | undefined;

// Levanta los consumidores de notificaciones y de eventos de dominio y el barrido de eventos pendientes.
export async function startWorkers(): Promise<void> {
  if (sweeper) return;
  await startNotificationConsumer();
  await startEventConsumer();
  sweeper = startEventSweeper();
}

// Detiene el barrido, deja de consumir y cierra las colas esperando el trabajo en curso.
// Cerrar Redis y Prisma queda a cargo del punto de entrada, que es quien los comparte
export async function stopWorkers(): Promise<void> {
  const running = sweeper;
  sweeper = undefined;
  await running?.stop();
  await closeNotificationQueue();
  await closeDomainEventQueue();
  logger.info('Trabajadores detenidos');
}
