import type { OperationDef } from '../../../domain/openapi/types.js';
import { listEventsQuerySchema } from '../../events/event.schemas.js';
import { TAG } from './common.js';
import { lists } from './shapes.js';

export const eventOperations: OperationDef[] = [
  {
    method: 'get',
    path: '/eventos',
    aliases: ['/events'],
    tag: TAG.events,
    summary: 'Consultar los eventos de dominio',
    description:
      'Exige `audit:read` con ámbito federativo: un rol con el permiso solo en un torneo no pasa y recibe 403 `OUT_OF_SCOPE`. ' +
      'Se puede filtrar por tipo, agregado, si ya fue procesado y rango de fechas (`desde`, `hasta`).',
    permission: 'audit:read',
    query: listEventsQuerySchema,
    responses: [{ status: 200, description: 'Lista paginada `{ data, meta }`', schema: lists.events }],
    errors: [401, 403, 422],
  },
];
