import type { OperationDef } from '../../../domain/openapi/types.js';
import {
  createPairingSchema,
  listPairingsQuerySchema,
  updatePairingSchema,
} from '../../pairings/pairing.schemas.js';
import { idParams, TAG } from './common.js';
import { lists, pairingShape } from './shapes.js';

const CODES = 'Códigos de error (409): `ROUND_NOT_EDITABLE`, `BOARD_TAKEN`, `PLAYER_ALREADY_PAIRED`.';

export const pairingOperations: OperationDef[] = [
  {
    method: 'get',
    path: '/emparejamientos',
    aliases: ['/pairings'],
    tag: TAG.pairings,
    summary: 'Listar emparejamientos',
    description: 'Listado paginado; se puede acotar por torneo, ronda y jugador.',
    query: listPairingsQuerySchema,
    responses: [{ status: 200, description: 'Lista paginada `{ data, meta }`', schema: lists.pairings }],
    errors: [401, 403, 422],
  },
  {
    method: 'post',
    path: '/emparejamientos',
    aliases: ['/pairings'],
    tag: TAG.pairings,
    summary: 'Crear un emparejamiento manual',
    description:
      'Sin jugador de negras (`null` o ausente) el emparejamiento es un descanso (bye). ' +
      'El torneo viaja en el cuerpo, así que el permiso por torneo se evalúa al ejecutar la operación. ' +
      CODES,
    permission: 'round:manage',
    body: createPairingSchema,
    responses: [{ status: 201, description: 'Emparejamiento creado', schema: pairingShape }],
    errors: [400, 401, 403, 409],
  },
  {
    method: 'get',
    path: '/emparejamientos/:id',
    aliases: ['/pairings/{id}'],
    tag: TAG.pairings,
    summary: 'Consultar un emparejamiento',
    params: idParams,
    responses: [{ status: 200, description: 'Emparejamiento', schema: pairingShape }],
    errors: [401, 403, 404],
  },
  {
    method: 'patch',
    path: '/emparejamientos/:id',
    aliases: ['/pairings/{id}'],
    tag: TAG.pairings,
    summary: 'Actualizar un emparejamiento',
    description: `El permiso se evalúa en el ámbito del torneo del emparejamiento. ${CODES}`,
    permission: 'round:manage',
    params: idParams,
    body: updatePairingSchema,
    responses: [{ status: 200, description: 'Emparejamiento actualizado', schema: pairingShape }],
    errors: [400, 401, 403, 404, 409],
  },
  {
    method: 'delete',
    path: '/emparejamientos/:id',
    aliases: ['/pairings/{id}'],
    tag: TAG.pairings,
    summary: 'Dar de baja un emparejamiento',
    description: 'Baja lógica. El permiso se evalúa en el ámbito del torneo del emparejamiento. Código de error: `ROUND_NOT_EDITABLE`.',
    permission: 'round:manage',
    params: idParams,
    responses: [{ status: 200, description: 'Emparejamiento dado de baja', schema: pairingShape }],
    errors: [401, 403, 404, 409],
  },
];
