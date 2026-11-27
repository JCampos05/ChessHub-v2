import { Queue, Worker, type ConnectionOptions } from 'bullmq';
import { queueUnavailable } from '../../shared/errors.js';
import { logger } from '../logger.js';
import type { DomainEventJob, FailedJob, JobHandler, JobQueue, NotificationJob } from '../queue.js';

export const NOTIFICATION_QUEUE_NAME = 'notifications';
export const DOMAIN_EVENT_QUEUE_NAME = 'domain-events';

// Tiempo máximo para que Redis acepte un trabajo: pasado este plazo la petición recibe 503 en lugar de colgarse
const ENQUEUE_TIMEOUT_MS = 2_000;
const CLOSE_TIMEOUT_MS = 2_000;
const WARN_INTERVAL_MS = 30_000;

export interface BullQueueOptions {
  redisUrl: string;
  attempts: number;
  backoffMs: number;
  // Distinta del nombre por omisión solo en pruebas, para no mezclar trabajos de ejecuciones distintas
  queueName?: string;
}

export interface BullJobQueueOptions<T> extends BullQueueOptions {
  queueName: string;
  // Nombre del tipo de trabajo dentro de la cola e identificador que evita duplicados
  jobName: string;
  jobId: (job: T) => string;
  // Textos del registro: cómo se llama la cola, el trabajo y qué se dice al descartarlo
  texts: { queue: string; enqueueFailed: string; discarded: string };
}

// BullMQ recibe opciones de conexión (no instancias de ioredis) derivadas de REDIS_URL, para no mezclar versiones del cliente
export function redisConnectionOptions(redisUrl: string): { host: string; port: number } & Record<string, unknown> {
  const url = new URL(redisUrl);
  const db = url.pathname.length > 1 ? Number(url.pathname.slice(1)) : undefined;
  return {
    host: url.hostname,
    port: url.port === '' ? 6379 : Number(url.port),
    ...(url.username === '' ? {} : { username: decodeURIComponent(url.username) }),
    ...(url.password === '' ? {} : { password: decodeURIComponent(url.password) }),
    ...(db === undefined || Number.isNaN(db) ? {} : { db }),
    ...(url.protocol === 'rediss:' ? { tls: {} } : {}),
  };
}

// Cola de producción: los trabajos viven en Redis y sobreviven a un reinicio del proceso
export class BullJobQueue<T extends object> implements JobQueue<T> {
  // Sin parámetros de tipo: los datos viajan como T y se tipan al entrar y al salir
  private readonly queue: Queue;
  private readonly connection: ReturnType<typeof redisConnectionOptions>;
  private worker: Worker | null = null;
  private lastWarnAt = 0;

  constructor(private readonly options: BullJobQueueOptions<T>) {
    this.connection = redisConnectionOptions(options.redisUrl);
    // El productor falla rápido con Redis caído; el consumidor (Worker) exige reintentos ilimitados por orden
    this.queue = new Queue(options.queueName, {
      connection: {
        ...this.connection,
        enableOfflineQueue: false,
        connectTimeout: 1_000,
        retryStrategy: (attempt: number) => Math.min(attempt * 200, 2_000),
      } as ConnectionOptions,
    });
    this.queue.on('error', (error) => this.warn(error));
  }

  private warn(error: unknown): void {
    const now = Date.now();
    if (now - this.lastWarnAt < WARN_INTERVAL_MS) return;
    this.lastWarnAt = now;
    logger.warn({ err: error }, `Redis no responde para ${this.options.texts.queue}`);
  }

  async enqueue(job: T): Promise<void> {
    let timer: NodeJS.Timeout | undefined;
    const deadline = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(queueUnavailable()), ENQUEUE_TIMEOUT_MS);
      timer.unref();
    });
    try {
      // El identificador del trabajo es el del recurso: encolar dos veces lo mismo no lo duplica
      await Promise.race([
        this.queue.add(this.options.jobName, job, {
          jobId: this.options.jobId(job),
          attempts: this.options.attempts,
          backoff: { type: 'exponential', delay: this.options.backoffMs },
          removeOnComplete: { age: 3_600, count: 1_000 },
          removeOnFail: false,
        }),
        deadline,
      ]);
    } catch (error) {
      if (error instanceof Error && error.name === 'AppError') throw error;
      logger.error({ err: error, job }, this.options.texts.enqueueFailed);
      throw queueUnavailable();
    } finally {
      clearTimeout(timer);
    }
  }

  async startConsumer(handler: JobHandler<T>): Promise<void> {
    if (this.worker) throw new Error('La cola ya tiene un consumidor');
    const attempts = this.options.attempts;
    const worker = new Worker(this.options.queueName, async (job) => handler(job.data as T), {
      connection: { ...this.connection, maxRetriesPerRequest: null } as ConnectionOptions,
      concurrency: 5,
    });
    worker.on('error', (error) => this.warn(error));
    // Agotados los intentos el trabajo se conserva en la lista de fallidos y solo queda el registro
    worker.on('failed', (job, error) => {
      if (job && job.attemptsMade >= (job.opts.attempts ?? attempts)) {
        logger.error({ err: error, job: job.data, attempts: job.attemptsMade }, this.options.texts.discarded);
      }
    });
    this.worker = worker;
    await worker.waitUntilReady();
  }

  async failed(): Promise<FailedJob<T>[]> {
    const jobs = await this.queue.getFailed();
    return jobs.map((job) => ({ job: job.data as T, attempts: job.attemptsMade, error: job.failedReason }));
  }

  // Solo para pruebas: deja la cola vacía
  async purge(): Promise<void> {
    await this.queue.obliterate({ force: true });
  }

  async close(): Promise<void> {
    const worker = this.worker;
    this.worker = null;
    const closing = Promise.all([worker?.close(), this.queue.close()]).then(() => undefined);
    // Con Redis caído el cierre ordenado puede no terminar: pasado el plazo se corta la conexión
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<void>((resolve) => {
      timer = setTimeout(() => {
        void worker?.close(true);
        void this.queue.disconnect();
        resolve();
      }, CLOSE_TIMEOUT_MS);
      timer.unref();
    });
    try {
      await Promise.race([closing, timeout]);
    } catch (error) {
      logger.warn({ err: error }, `No se pudo cerrar limpiamente ${this.options.texts.queue}`);
    } finally {
      clearTimeout(timer);
    }
  }
}

export class BullNotificationQueue extends BullJobQueue<NotificationJob> {
  constructor(options: BullQueueOptions) {
    super({
      ...options,
      queueName: options.queueName ?? NOTIFICATION_QUEUE_NAME,
      jobName: 'state-change',
      jobId: (job) => job.changeId,
      texts: {
        queue: 'la cola de notificaciones',
        enqueueFailed: 'Redis no aceptó el trabajo de notificación',
        discarded: 'Notificación descartada tras agotar los intentos',
      },
    });
  }
}

export class BullDomainEventQueue extends BullJobQueue<DomainEventJob> {
  constructor(options: BullQueueOptions) {
    super({
      ...options,
      queueName: options.queueName ?? DOMAIN_EVENT_QUEUE_NAME,
      jobName: 'domain-event',
      jobId: (job) => job.eventId,
      texts: {
        queue: 'la cola de eventos de dominio',
        enqueueFailed: 'Redis no aceptó el trabajo de evento de dominio',
        discarded: 'Evento de dominio descartado tras agotar los intentos',
      },
    });
  }
}
