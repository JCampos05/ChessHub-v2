import { z } from 'zod';
import { EVENT_TYPES } from '../../domain/events/catalog.js';
import { withAliases } from '../../shared/aliases.js';
import { booleanQuery, paginationQuerySchema } from '../../shared/pagination.js';
import { hasValidRange, invalidRangeIssue, rangeBound } from '../../shared/time-range.js';

const queryAliases = withAliases({
  type: ['tipo'],
  aggregateId: ['agregadoId'],
  processed: ['procesado'],
});

export const listEventsQuerySchema = z.preprocess(
  queryAliases,
  z
    .object({
      page: paginationQuerySchema.shape.page,
      limit: paginationQuerySchema.shape.limit,
      type: z.enum(EVENT_TYPES, { error: `El tipo debe ser ${EVENT_TYPES.join(', ')}` }).optional(),
      aggregateId: z.uuid({ error: 'El agregado no es un identificador válido' }).optional(),
      processed: booleanQuery.optional(),
      desde: rangeBound('start').optional(),
      hasta: rangeBound('end').optional(),
    })
    .refine(hasValidRange, invalidRangeIssue),
);

export type ListEventsQuery = z.infer<typeof listEventsQuerySchema>;
