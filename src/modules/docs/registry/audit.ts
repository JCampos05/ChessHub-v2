import type { OperationDef } from '../../../domain/openapi/types.js';
import { listAuditLogsQuerySchema } from '../../audit/audit.schemas.js';
import { TAG } from './common.js';
import { lists } from './shapes.js';

export const auditOperations: OperationDef[] = [
  {
    method: 'get',
    path: '/audit-logs',
    tag: TAG.audit,
    summary: 'Consultar la bitácora',
    description:
      'Exige `audit:read` con ámbito federativo: un rol con el permiso solo en un torneo no pasa y recibe 403 `OUT_OF_SCOPE`. ' +
      'La entidad y la acción se aceptan en cualquier capitalización. `desde` y `hasta` acotan el rango de fechas.',
    permission: 'audit:read',
    query: listAuditLogsQuerySchema,
    responses: [{ status: 200, description: 'Lista paginada `{ data, meta }`', schema: lists.auditLogs }],
    errors: [401, 403, 422],
  },
];
