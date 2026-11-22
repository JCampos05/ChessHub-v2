import { env } from '../../config/env.js';
import { logger } from '../../lib/logger.js';
import { getDomainEventQueue } from '../../lib/queue.js';
import { eventRepository } from './event.repository.js';

export interface SweepOptions {
  maxAttempts?: number;
  minAgeMs?: number;
  batch?: number;
}

// Un barrido: reencola los eventos pendientes con intentos disponibles y antigüedad suficiente, por lote.
// Con la cola de Redis el identificador del trabajo es el id del evento, así que un evento ya encolado no se duplica;
// en cualquier caso el consumidor es idempotente. Devuelve cuántos reencoló
export async function sweepOnce(options: SweepOptions = {}): Promise<number> {
  const maxAttempts = options.maxAttempts ?? env.EVENT_ATTEMPTS;
  const minAgeMs = options.minAgeMs ?? env.EVENT_SWEEP_MIN_AGE_MS;
  const batch = options.batch ?? env.EVENT_SWEEP_BATCH;

  const pending = await eventRepository.findPending({
    maxAttempts,
    olderThan: new Date(Date.now() - minAgeMs),
    batch,
  });

  let enqueued = 0;
  for (const { id } of pending) {
    try {
      await getDomainEventQueue().enqueue({ eventId: id });
      enqueued += 1;
    } catch (error) {
      // La cola sigue caída: se detiene el lote y se reintenta en el siguiente barrido
      logger.warn({ err: error, eventId: id }, 'El barrido no pudo encolar el evento');
      break;
    }
  }
  return enqueued;
}

export interface EventSweeper {
  // Detiene el temporizador y espera el barrido en curso
  stop(): Promise<void>;
}

// Barrido periódico. El temporizador no mantiene vivo el proceso (unref) y no se solapan dos barridos
export function startEventSweeper(options: SweepOptions & { intervalMs?: number } = {}): EventSweeper {
  const intervalMs = options.intervalMs ?? env.EVENT_SWEEP_INTERVAL_MS;
  let running: Promise<void> | null = null;

  const timer = setInterval(() => {
    if (running) return;
    running = sweepOnce(options)
      .then((count) => {
        if (count > 0) logger.info({ count }, 'Barrido de eventos: reencolados');
      })
      .catch((error: unknown) => logger.error({ err: error }, 'Falló el barrido de eventos'))
      .finally(() => {
        running = null;
      });
  }, intervalMs);
  timer.unref();

  logger.info({ intervalMs }, 'Barrido de eventos iniciado');
  return {
    async stop() {
      clearInterval(timer);
      await running;
    },
  };
}
