import type { DomainEvent } from '../../generated/prisma/client.js';

export interface EventDto {
  id: string;
  type: string;
  aggregateType: string;
  aggregateId: string;
  payload: unknown;
  actorId: string | null;
  occurredAt: string;
  processedAt: string | null;
  attempts: number;
}

// El último error de procesamiento queda solo en la base: puede traer detalles internos
export const toEventDto = (row: DomainEvent): EventDto => ({
  id: row.id,
  type: row.type,
  aggregateType: row.aggregateType,
  aggregateId: row.aggregateId,
  payload: row.payload,
  actorId: row.actorId,
  occurredAt: row.occurredAt.toISOString(),
  processedAt: row.processedAt?.toISOString() ?? null,
  attempts: row.attempts,
});
