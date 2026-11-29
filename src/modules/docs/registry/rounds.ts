import type { OperationDef } from '../../../domain/openapi/types.js';
import { createRoundSchema, listRoundsQuerySchema, updateRoundSchema } from '../../rounds/round.schemas.js';
import { idParams, TAG } from './common.js';
import { lists, roundShape } from './shapes.js';

export const roundOperations: OperationDef[] = [
  {
    method: 'get',
    path: '/rondas',
    aliases: ['/rounds'],
    tag: TAG.rounds,
    summary: 'Listar rondas',
    description: 'Listado paginado; `tournamentId` (o `torneoId`) acota al torneo y `status` al estado de la ronda.',
    query: listRoundsQuerySchema,
    responses: [{ status: 200, description: 'Lista paginada `{ data, meta }`', schema: lists.rounds }],
    errors: [401, 403, 422],
  },
  {
    method: 'post',
    path: '/rondas',
    aliases: ['/rounds'],
    tag: TAG.rounds,
    summary: 'Crear una ronda',
    description:
      'El torneo viaja en el cuerpo, así que el permiso por torneo se evalúa al ejecutar la operación. ' +
      'Códigos de error: `ROUND_DUPLICATE`. Un torneo inexistente responde 400 con `REFERENCE_NOT_FOUND`.',
    permission: 'round:manage',
    body: createRoundSchema,
    responses: [{ status: 201, description: 'Ronda creada', schema: roundShape }],
    errors: [400, 401, 403, 409],
  },
  {
    method: 'get',
    path: '/rondas/:id',
    aliases: ['/rounds/{id}'],
    tag: TAG.rounds,
    summary: 'Consultar una ronda',
    params: idParams,
    responses: [{ status: 200, description: 'Ronda', schema: roundShape }],
    errors: [401, 403, 404],
  },
  {
    method: 'patch',
    path: '/rondas/:id',
    aliases: ['/rounds/{id}'],
    tag: TAG.rounds,
    summary: 'Actualizar una ronda',
    description:
      'El permiso se evalúa en el ámbito del torneo de la ronda. Códigos de error: `ROUND_NOT_EDITABLE`, `ROUND_DUPLICATE`.',
    permission: 'round:manage',
    params: idParams,
    body: updateRoundSchema,
    responses: [{ status: 200, description: 'Ronda actualizada', schema: roundShape }],
    errors: [400, 401, 403, 404, 409],
  },
  {
    method: 'delete',
    path: '/rondas/:id',
    aliases: ['/rounds/{id}'],
    tag: TAG.rounds,
    summary: 'Dar de baja una ronda',
    description:
      'Baja lógica. Una ronda que ya inició o terminó no se puede dar de baja (`ROUND_NOT_EDITABLE`). ' +
      'El permiso se evalúa en el ámbito del torneo de la ronda.',
    permission: 'round:manage',
    params: idParams,
    responses: [{ status: 200, description: 'Ronda dada de baja', schema: roundShape }],
    errors: [401, 403, 404, 409],
  },
];
