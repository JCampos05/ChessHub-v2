import type { DomainEvent } from '../../generated/prisma/client.js';
import { logger } from '../../lib/logger.js';
import { getDomainEventQueue } from '../../lib/queue.js';
import { eventRepository } from './event.repository.js';
import { recomputeSummary } from './event.projection.js';

// Torneo al que afecta el evento: el payload lo trae siempre; si no, el agregado es el propio torneo
function tournamentOf(event: DomainEvent): string | null {
  const fromPayload = (event.payload as { tournamentId?: unknown } | null)?.tournamentId;
  if (typeof fromPayload === 'string') return fromPayload;
  return event.aggregateType === 'tournament' ? event.aggregateId : null;
}

// Procesa un evento de forma idempotente: recalcula el resumen del torneo y lo marca como procesado una sola vez.
// Un fallo suma un intento, guarda el error y se relanza para que la cola reintente. Procesarlo de nuevo es inofensivo
export async function processEvent(eventId: string): Promise<void> {
  const event = await eventRepository.findById(eventId);
  if (!event) {
    logger.warn({ eventId }, 'Evento de dominio inexistente: se ignora');
    return;
  }
  if (event.processedAt) return;

  try {
    const tournamentId = tournamentOf(event);
    const summary =
      tournamentId === null ? null : await recomputeSummary(tournamentId, { id: event.id, occurredAt: event.occurredAt });
    if (summary === null) {
      // Torneo borrado o ausente: no hay nada que proyectar y reintentar no lo arreglaría
      logger.warn({ eventId, type: event.type, tournamentId }, 'Evento de un torneo inexistente: se marca como procesado');
    }
    await eventRepository.markProcessed(event.id);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await eventRepository.recordFailure(event.id, message);
    throw error;
  }
}

// Conecta la cola de eventos con el procesamiento
export async function startEventConsumer(): Promise<void> {
  await getDomainEventQueue().startConsumer((job) => processEvent(job.eventId));
  logger.info('Consumidor de eventos de dominio iniciado');
}
