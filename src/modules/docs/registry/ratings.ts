import type { OperationDef } from '../../../domain/openapi/types.js';
import { createRatingSchema, listRatingsQuerySchema } from '../../ratings/rating.schemas.js';
import { idParams, TAG } from './common.js';
import { lists, ratingShape } from './shapes.js';

export const ratingOperations: OperationDef[] = [
  {
    method: 'get',
    path: '/jugadores/:id/ratings',
    aliases: ['/players/{id}/ratings'],
    tag: TAG.ratings,
    summary: 'Historial de ratings de un jugador',
    description: 'Ratings por sistema (FIDE, NATIONAL, STATE) y ritmo (STANDARD, RAPID, BLITZ), del más reciente al más antiguo.',
    params: idParams,
    query: listRatingsQuerySchema,
    responses: [{ status: 200, description: 'Lista paginada `{ data, meta }`', schema: lists.ratings }],
    errors: [401, 403, 404, 422],
  },
  {
    method: 'post',
    path: '/jugadores/:id/ratings',
    aliases: ['/players/{id}/ratings'],
    tag: TAG.ratings,
    summary: 'Registrar un rating',
    description:
      'Agrega un valor al historial del jugador; no reemplaza los anteriores. El rating estatal (`STATE`) exige `stateCode`; los demás sistemas no lo llevan. ' +
      'Código de error: `RATING_DUPLICATE`.',
    permission: 'rating:update',
    params: idParams,
    body: createRatingSchema,
    responses: [{ status: 201, description: 'Rating registrado', schema: ratingShape }],
    errors: [400, 401, 403, 404, 409],
  },
];
