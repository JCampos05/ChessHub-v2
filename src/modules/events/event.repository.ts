import type { Prisma } from '../../generated/prisma/client.js';
import { prisma } from '../../lib/prisma.js';
import { toSkipTake } from '../../shared/pagination.js';
import type { ListEventsQuery } from './event.schemas.js';

const LAST_ERROR_MAX = 1000;

export interface PendingEventFilter {
  // Solo eventos con menos intentos que el tope
  maxAttempts: number;
  // Solo eventos más antiguos que esta fecha: deja margen al encolado normal tras el commit
  olderThan: Date;
  batch: number;
}

export const eventRepository = {
  findById(id: string) {
    return prisma.domainEvent.findUnique({ where: { id } });
  },

  // Marca el evento como procesado una sola vez: si otro consumidor ya lo hizo, no cambia nada
  async markProcessed(id: string): Promise<boolean> {
    const { count } = await prisma.domainEvent.updateMany({
      where: { id, processedAt: null },
      data: { processedAt: new Date(), lastError: null },
    });
    return count === 1;
  },

  async recordFailure(id: string, message: string): Promise<void> {
    await prisma.domainEvent.updateMany({
      where: { id, processedAt: null },
      data: { attempts: { increment: 1 }, lastError: message.slice(0, LAST_ERROR_MAX) },
    });
  },

  // Eventos pendientes para el barrido, del más antiguo al más reciente (usa el índice parcial de pendientes)
  findPending(filter: PendingEventFilter) {
    return prisma.domainEvent.findMany({
      where: { processedAt: null, attempts: { lt: filter.maxAttempts }, occurredAt: { lt: filter.olderThan } },
      orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
      take: filter.batch,
      select: { id: true },
    });
  },

  async list(query: ListEventsQuery) {
    const occurredAt: Prisma.DateTimeFilter = {
      ...(query.desde ? { gte: query.desde } : {}),
      ...(query.hasta ? { lte: query.hasta } : {}),
    };
    const where: Prisma.DomainEventWhereInput = {
      ...(query.type ? { type: query.type } : {}),
      ...(query.aggregateId ? { aggregateId: query.aggregateId } : {}),
      ...(query.processed === undefined ? {} : { processedAt: query.processed ? { not: null } : null }),
      ...(Object.keys(occurredAt).length > 0 ? { occurredAt } : {}),
    };
    const [rows, total] = await prisma.$transaction([
      prisma.domainEvent.findMany({
        where,
        orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
        ...toSkipTake(query.page, query.limit),
      }),
      prisma.domainEvent.count({ where }),
    ]);
    return { rows, total };
  },
};
