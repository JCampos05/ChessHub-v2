import { z } from 'zod';
import { withAliases } from '../../shared/aliases.js';
import { paginationQuerySchema } from '../../shared/pagination.js';
import { hasValidRange, invalidRangeIssue, rangeBound } from '../../shared/time-range.js';

export const AUDIT_ENTITY_TYPES = ['tournament', 'registration', 'round', 'pairing', 'game'] as const;
export const AUDIT_ACTIONS = ['CREATE', 'UPDATE', 'DELETE_LOGICAL', 'STATE_CHANGE', 'RESULT'] as const;

const queryAliases = withAliases({
  entityType: ['entidad'],
  entityId: ['entidadId'],
  action: ['accion'],
});

// La entidad y la acción se aceptan en cualquier capitalización
const normalize =
  (transform: (value: string) => string) =>
  (raw: unknown): unknown => {
    const aliased = queryAliases(raw);
    if (typeof aliased !== 'object' || aliased === null) return aliased;
    const input = { ...(aliased as Record<string, unknown>) };
    if (typeof input['entityType'] === 'string') input['entityType'] = input['entityType'].trim().toLowerCase();
    if (typeof input['action'] === 'string') input['action'] = transform(input['action'].trim());
    return input;
  };

const uuid = (label: string) => z.uuid({ error: `${label} no es un identificador válido` });

export const listAuditLogsQuerySchema = z.preprocess(
  normalize((value) => value.toUpperCase()),
  z
    .object({
      page: paginationQuerySchema.shape.page,
      limit: paginationQuerySchema.shape.limit,
      entityType: z.enum(AUDIT_ENTITY_TYPES, { error: `La entidad debe ser ${AUDIT_ENTITY_TYPES.join(', ')}` }).optional(),
      entityId: uuid('La entidad').optional(),
      actorId: uuid('El actor').optional(),
      action: z.enum(AUDIT_ACTIONS, { error: `La acción debe ser ${AUDIT_ACTIONS.join(', ')}` }).optional(),
      desde: rangeBound('start').optional(),
      hasta: rangeBound('end').optional(),
    })
    .refine(hasValidRange, invalidRangeIssue),
);

export type ListAuditLogsQuery = z.infer<typeof listAuditLogsQuerySchema>;
