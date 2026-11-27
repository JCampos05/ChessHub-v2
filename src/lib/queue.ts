import { env } from '../config/env.js';
import { BullDomainEventQueue, BullNotificationQueue } from './adapters/queue-bullmq.js';
import { MemoryDomainEventQueue, MemoryNotificationQueue } from './adapters/queue-memory.js';

// Un error lanzado por el manejador significa «reintentar»; agotados los intentos el trabajo pasa a fallidos
export type JobHandler<T> = (job: T) => Promise<void>;

export interface FailedJob<T> {
  job: T;
  attempts: number;
  error: string;
}

export interface JobQueue<T> {
  // Falla con QUEUE_UNAVAILABLE (503) si la cola no acepta el trabajo
  enqueue(job: T): Promise<void>;
  // Registra el consumidor; solo puede haber uno por proceso
  startConsumer(handler: JobHandler<T>): Promise<void>;
  close(): Promise<void>;
}

// Trabajo de notificación: el cambio de estado ya está guardado; el consumidor resuelve destinatarios y envía
export interface NotificationJob {
  changeId: string;
  tournamentId: string;
}

export type NotificationHandler = JobHandler<NotificationJob>;
export type FailedNotificationJob = FailedJob<NotificationJob>;
export type NotificationQueue = JobQueue<NotificationJob>;

// Trabajo de evento de dominio: el evento ya está guardado en la base; el consumidor lo procesa por su id
export interface DomainEventJob {
  eventId: string;
}

export type DomainEventHandler = JobHandler<DomainEventJob>;
export type FailedDomainEventJob = FailedJob<DomainEventJob>;
export type DomainEventQueue = JobQueue<DomainEventJob>;

let notificationQueue: NotificationQueue | undefined;
let domainEventQueue: DomainEventQueue | undefined;

// Cola única del proceso. Con REDIS_URL los trabajos viven en Redis (BullMQ); sin ella, en memoria (pruebas y desarrollo)
export function getNotificationQueue(): NotificationQueue {
  if (notificationQueue) return notificationQueue;
  const options = { attempts: env.NOTIFICATION_ATTEMPTS, backoffMs: env.NOTIFICATION_BACKOFF_MS };
  notificationQueue = env.REDIS_URL
    ? new BullNotificationQueue({ ...options, redisUrl: env.REDIS_URL })
    : new MemoryNotificationQueue(options);
  return notificationQueue;
}

export async function closeNotificationQueue(): Promise<void> {
  if (!notificationQueue) return;
  const current = notificationQueue;
  notificationQueue = undefined;
  await current.close();
}

// Cola de eventos de dominio: nombre propio y trabajo { eventId }, con el id del evento como identificador
export function getDomainEventQueue(): DomainEventQueue {
  if (domainEventQueue) return domainEventQueue;
  const options = { attempts: env.EVENT_ATTEMPTS, backoffMs: env.EVENT_BACKOFF_MS };
  domainEventQueue = env.REDIS_URL
    ? new BullDomainEventQueue({ ...options, redisUrl: env.REDIS_URL })
    : new MemoryDomainEventQueue(options);
  return domainEventQueue;
}

export async function closeDomainEventQueue(): Promise<void> {
  if (!domainEventQueue) return;
  const current = domainEventQueue;
  domainEventQueue = undefined;
  await current.close();
}
