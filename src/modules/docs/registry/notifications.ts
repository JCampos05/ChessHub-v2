import type { OperationDef } from '../../../domain/openapi/types.js';
import { listNotificationsQuerySchema } from '../../notifications/notification.schemas.js';
import { idParams, TAG } from './common.js';
import { countShape, lists, notificationShape, updatedShape } from './shapes.js';

export const notificationOperations: OperationDef[] = [
  {
    method: 'get',
    path: '/notificaciones',
    aliases: ['/notifications'],
    tag: TAG.notifications,
    summary: 'Bandeja de notificaciones',
    description: 'Solo las de la persona autenticada. `leida=true` devuelve las leídas y `leida=false` las pendientes.',
    query: listNotificationsQuerySchema,
    responses: [{ status: 200, description: 'Lista paginada `{ data, meta }`', schema: lists.notifications }],
    errors: [401, 403, 422],
  },
  {
    method: 'get',
    path: '/notificaciones/unread-count',
    aliases: ['/notifications/unread-count'],
    tag: TAG.notifications,
    summary: 'Cantidad de notificaciones sin leer',
    responses: [{ status: 200, description: 'Conteo `{ count }`', schema: countShape }],
    errors: [401, 403],
  },
  {
    method: 'patch',
    path: '/notificaciones/leer-todas',
    aliases: ['/notifications/read-all'],
    tag: TAG.notifications,
    summary: 'Marcar todas como leídas',
    responses: [{ status: 200, description: 'Cantidad marcada `{ updated }`', schema: updatedShape }],
    errors: [401, 403],
  },
  {
    method: 'patch',
    path: '/notificaciones/:id/leida',
    aliases: ['/notifications/{id}/read'],
    tag: TAG.notifications,
    summary: 'Marcar una notificación como leída',
    description: 'Una notificación ajena responde igual que una inexistente (404): no se revela que existe.',
    params: idParams,
    responses: [{ status: 200, description: 'Notificación marcada como leída', schema: notificationShape }],
    errors: [401, 403, 404],
  },
];
