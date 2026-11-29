import type { OperationDef } from '../../../domain/openapi/types.js';
import { createGameSchema, listGamesQuerySchema, updateGameSchema } from '../../games/game.schemas.js';
import {
  pendingGamesQuerySchema,
  recordResultSchema,
  resultHistoryQuerySchema,
} from '../../games/result/game-result.schemas.js';
import { idParams, TAG } from './common.js';
import { gameShape, lists } from './shapes.js';

const RESULT_DESCRIPTION =
  'Registra o corrige el resultado de la partida. El resultado admite `1-0`, `0-1`, `1/2-1/2`, `blancas`, `negras`, `tablas` ' +
  'o el código (`WHITE_WINS`, `BLACK_WINS`, `DRAW`), y también se puede enviar como `resultado`; el motivo como `motivo`. ' +
  'Enviar la `version` que vio el cliente evita pisar un cambio ajeno. Repetir el mismo resultado no cambia nada. ' +
  'Cuando ya no quedan partidas pendientes la ronda termina. Códigos de error (409): `ROUND_NOT_IN_PROGRESS`, `VERSION_CONFLICT`. ' +
  'El permiso se evalúa en el ámbito del torneo de la partida. `PUT` y `PATCH` son equivalentes.';

const RESULT_EXAMPLE = { result: '1-0', version: 1, reason: 'Resultado capturado de la hoja de la mesa' };

export const gameOperations: OperationDef[] = [
  {
    method: 'get',
    path: '/partidas',
    aliases: ['/games'],
    tag: TAG.games,
    summary: 'Listar partidas',
    description: 'Listado paginado; se puede acotar por torneo, ronda, jugador y resultado.',
    query: listGamesQuerySchema,
    responses: [{ status: 200, description: 'Lista paginada `{ data, meta }`', schema: lists.games }],
    errors: [401, 403, 422],
  },
  {
    method: 'post',
    path: '/partidas',
    aliases: ['/games'],
    tag: TAG.games,
    summary: 'Crear una partida',
    description:
      'El torneo viaja en el cuerpo, así que el permiso por torneo se evalúa al ejecutar la operación. ' +
      'Códigos de error (409): `ROUND_NOT_EDITABLE`, `GAME_DUPLICATE`.',
    permission: 'game:manage',
    body: createGameSchema,
    responses: [{ status: 201, description: 'Partida creada', schema: gameShape }],
    errors: [400, 401, 403, 409],
  },
  {
    method: 'get',
    path: '/partidas/pendientes',
    aliases: ['/games/pending'],
    tag: TAG.games,
    summary: 'Partidas pendientes de resultado',
    description:
      'Partidas sin resultado de rondas en curso, dentro del ámbito de quien consulta. Sin ámbito sobre ningún torneo devuelve la lista vacía.',
    permission: 'game:manage',
    query: pendingGamesQuerySchema,
    responses: [{ status: 200, description: 'Lista paginada `{ data, meta }`', schema: lists.games }],
    errors: [401, 403, 422],
  },
  {
    method: 'put',
    path: '/partidas/:id/resultado',
    aliases: ['/games/{id}/result'],
    tag: TAG.games,
    summary: 'Registrar el resultado de una partida (PUT)',
    description: RESULT_DESCRIPTION,
    permission: 'game:manage',
    params: idParams,
    body: recordResultSchema,
    bodyExample: RESULT_EXAMPLE,
    responses: [{ status: 200, description: 'Partida con su resultado', schema: gameShape }],
    errors: [400, 401, 403, 404, 409],
  },
  {
    method: 'patch',
    path: '/partidas/:id/resultado',
    aliases: ['/games/{id}/result'],
    tag: TAG.games,
    summary: 'Registrar el resultado de una partida (PATCH)',
    description: RESULT_DESCRIPTION,
    permission: 'game:manage',
    params: idParams,
    body: recordResultSchema,
    bodyExample: RESULT_EXAMPLE,
    responses: [{ status: 200, description: 'Partida con su resultado', schema: gameShape }],
    errors: [400, 401, 403, 404, 409],
  },
  {
    method: 'get',
    path: '/partidas/:id/historial-resultados',
    aliases: ['/games/{id}/result-history'],
    tag: TAG.games,
    summary: 'Historial de resultados de una partida',
    description: 'Cada registro o corrección, con su autoría y su motivo.',
    params: idParams,
    query: resultHistoryQuerySchema,
    responses: [{ status: 200, description: 'Lista paginada `{ data, meta }`', schema: lists.resultChanges }],
    errors: [401, 403, 404, 422],
  },
  {
    method: 'get',
    path: '/partidas/:id',
    aliases: ['/games/{id}'],
    tag: TAG.games,
    summary: 'Consultar una partida',
    params: idParams,
    responses: [{ status: 200, description: 'Partida', schema: gameShape }],
    errors: [401, 403, 404],
  },
  {
    method: 'patch',
    path: '/partidas/:id',
    aliases: ['/games/{id}'],
    tag: TAG.games,
    summary: 'Actualizar una partida',
    description: 'Solo el PGN y la fecha de juego; el resultado se registra con `/resultado`. El permiso se evalúa en el ámbito del torneo.',
    permission: 'game:manage',
    params: idParams,
    body: updateGameSchema,
    responses: [{ status: 200, description: 'Partida actualizada', schema: gameShape }],
    errors: [400, 401, 403, 404, 409],
  },
  {
    method: 'delete',
    path: '/partidas/:id',
    aliases: ['/games/{id}'],
    tag: TAG.games,
    summary: 'Dar de baja una partida',
    description:
      'Baja lógica. Una partida con resultado no se da de baja (`GAME_HAS_RESULT`). El permiso se evalúa en el ámbito del torneo.',
    permission: 'game:manage',
    params: idParams,
    responses: [{ status: 200, description: 'Partida dada de baja', schema: gameShape }],
    errors: [401, 403, 404, 409],
  },
];
