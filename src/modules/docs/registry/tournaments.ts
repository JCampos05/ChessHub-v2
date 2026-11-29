import { z } from 'zod';
import type { OperationDef } from '../../../domain/openapi/types.js';
import {
  tournamentStandingsQuerySchema,
  tournamentTiebreaksQuerySchema,
} from '../../reporting/report.schemas.js';
import {
  changeStateSchema,
  namedStateSchema,
  stateHistoryQuerySchema,
} from '../../tournaments/state/tournament-state.schemas.js';
import {
  createTournamentSchema,
  listTournamentsQuerySchema,
  updateTournamentSchema,
} from '../../tournaments/tournament.schemas.js';
import { idParams, TAG } from './common.js';
import {
  categoryShape,
  dataOnlyShape,
  generatedRoundShape,
  lists,
  messageShape,
  summaryShape,
  tiebreaksShape,
  tournamentShape,
} from './shapes.js';

const categoryParams = idParams.extend({ categoryId: z.uuid().describe('Identificador de la categoría') });

// Permisos por torneo: se evalúan con el ámbito del torneo (federación, estado u organizador).
const SCOPE_NOTE = 'El permiso se evalúa en el ámbito del torneo: sin asignación sobre él responde 403.';

// Transiciones por nombre: el mismo cambio que `PATCH /torneos/:id/estado`, con el destino en la ruta.
const STATE_TRANSITIONS = [
  { name: 'convocatoria', code: 'REGISTRATION_OPEN', summary: 'Abrir la convocatoria' },
  { name: 'inscripciones_cerradas', code: 'REGISTRATION_CLOSED', summary: 'Cerrar las inscripciones' },
  { name: 'en_juego', code: 'IN_PROGRESS', summary: 'Iniciar el torneo' },
  { name: 'ronda_en_curso', code: 'ROUND_IN_PROGRESS', summary: 'Marcar una ronda en curso' },
  { name: 'finalizado', code: 'FINISHED', summary: 'Finalizar el torneo' },
  { name: 'cancelado', code: 'CANCELLED', summary: 'Cancelar el torneo' },
] as const;

const transitionOperations: OperationDef[] = STATE_TRANSITIONS.map(({ name, code, summary }) => ({
  method: 'patch',
  path: `/torneos/:id/${name}`,
  tag: TAG.states,
  summary,
  description:
    `Pasa el torneo al estado \`${code}\`. El cuerpo es opcional; el motivo (\`motivo\` o \`reason\`) se registra en el historial. ` +
    'Una transición no permitida desde el estado actual responde 422 con `INVALID_STATE_TRANSITION`, y una que no cumple ' +
    `sus condiciones, 422 con \`STATE_PRECONDITION_FAILED\`. ${SCOPE_NOTE}`,
  permission: 'tournament:update',
  params: idParams,
  body: namedStateSchema,
  responses: [{ status: 200, description: 'Torneo con su nuevo estado', schema: tournamentShape }],
  errors: [400, 401, 403, 404, 422],
}));

export const tournamentOperations: OperationDef[] = [
  {
    method: 'get',
    path: '/torneos',
    aliases: ['/tournaments'],
    tag: TAG.tournaments,
    summary: 'Listar torneos',
    description:
      'Listado paginado. `estado` acepta varios valores separados por coma, por nombre (`convocatoria,en_juego`) o por número; ' +
      '`abiertas=true` devuelve los que están en convocatoria y aún no empiezan.',
    query: listTournamentsQuerySchema,
    responses: [{ status: 200, description: 'Lista paginada `{ data, meta }`', schema: lists.tournaments }],
    errors: [401, 403, 422],
  },
  {
    method: 'post',
    path: '/torneos',
    aliases: ['/tournaments'],
    tag: TAG.tournaments,
    summary: 'Crear un torneo',
    description:
      'La fecha de fin no puede ser anterior a la de inicio (`INVALID_DATE_RANGE`). Si el cuerpo hace referencia a una categoría o ' +
      'registro que no existe responde 400 con `REFERENCE_NOT_FOUND`.',
    permission: 'tournament:create',
    body: createTournamentSchema,
    bodyExample: {
      name: 'Torneo Abierto de Ejemplo',
      city: 'Ciudad Ejemplo',
      startDate: '2026-12-12',
      endDate: '2026-12-13',
      roundsPlanned: 5,
      maxPlayers: 64,
    },
    responses: [{ status: 201, description: 'Torneo creado', schema: tournamentShape }],
    errors: [400, 401, 403, 409],
  },
  {
    method: 'get',
    path: '/torneos/:id',
    aliases: ['/tournaments/{id}'],
    tag: TAG.tournaments,
    summary: 'Consultar un torneo',
    params: idParams,
    responses: [{ status: 200, description: 'Torneo', schema: tournamentShape }],
    errors: [401, 403, 404],
  },
  {
    method: 'patch',
    path: '/torneos/:id',
    aliases: ['/tournaments/{id}'],
    tag: TAG.tournaments,
    summary: 'Actualizar un torneo',
    description:
      `Actualización parcial; el estado no se edita aquí (ver las transiciones). ${SCOPE_NOTE} ` +
      'Códigos de error: `TOURNAMENT_NOT_EDITABLE`, `CAPACITY_BELOW_REGISTERED`, `INVALID_DATE_RANGE`.',
    permission: 'tournament:update',
    params: idParams,
    body: updateTournamentSchema,
    responses: [{ status: 200, description: 'Torneo actualizado', schema: tournamentShape }],
    errors: [400, 401, 403, 404, 409],
  },
  {
    method: 'delete',
    path: '/torneos/:id',
    aliases: ['/tournaments/{id}'],
    tag: TAG.tournaments,
    summary: 'Dar de baja un torneo',
    description:
      'Baja lógica: el historial se conserva y repetirla no cambia nada. Un torneo en juego no puede darse de baja ' +
      `(\`TOURNAMENT_NOT_EDITABLE\`, 409). ${SCOPE_NOTE}`,
    permission: 'tournament:update',
    params: idParams,
    responses: [{ status: 200, description: 'Torneo dado de baja', schema: tournamentShape }],
    errors: [401, 403, 404, 409],
  },
  {
    method: 'get',
    path: '/torneos/:id/categorias',
    aliases: ['/tournaments/{id}/categories'],
    tag: TAG.tournaments,
    summary: 'Categorías de un torneo',
    description: 'Devuelve `{ data }` con las categorías vinculadas al torneo.',
    params: idParams,
    responses: [{ status: 200, description: 'Categorías del torneo', schema: dataOnlyShape(categoryShape) }],
    errors: [401, 403, 404],
  },
  {
    method: 'put',
    path: '/torneos/:id/categorias/:categoryId',
    aliases: ['/tournaments/{id}/categories/{categoryId}'],
    tag: TAG.tournaments,
    summary: 'Vincular una categoría al torneo',
    description:
      'Es idempotente: vincular una categoría ya vinculada no cambia nada. Una categoría inexistente o inactiva responde 400 con ' +
      '`REFERENCE_NOT_FOUND`; un torneo finalizado o cancelado ya no se modifica (`TOURNAMENT_NOT_EDITABLE`, 409). ' +
      SCOPE_NOTE,
    permission: 'tournament:update',
    params: categoryParams,
    responses: [{ status: 200, description: 'Categoría vinculada', schema: categoryShape }],
    errors: [400, 401, 403, 404, 409],
  },
  {
    method: 'delete',
    path: '/torneos/:id/categorias/:categoryId',
    aliases: ['/tournaments/{id}/categories/{categoryId}'],
    tag: TAG.tournaments,
    summary: 'Desvincular una categoría del torneo',
    description:
      'Es idempotente: desvincular una categoría que no estaba vinculada no cambia nada. Un torneo finalizado o cancelado ya no se ' +
      `modifica (\`TOURNAMENT_NOT_EDITABLE\`, 409). ${SCOPE_NOTE}`,
    permission: 'tournament:update',
    params: categoryParams,
    responses: [{ status: 200, description: 'Mensaje de confirmación `{ message }`', schema: messageShape }],
    errors: [401, 403, 404, 409],
  },
  {
    method: 'post',
    path: '/torneos/:id/rondas/generar',
    aliases: ['/tournaments/{id}/rounds/generate'],
    tag: TAG.rounds,
    summary: 'Cerrar la ronda anterior y generar la siguiente',
    description:
      'Genera la ronda con el emparejamiento suizo a partir de los resultados. ' +
      `${SCOPE_NOTE} Códigos de error: \`TOURNAMENT_NOT_IN_PROGRESS\`, \`PREVIOUS_ROUND_UNFINISHED\`, ` +
      '`ROUNDS_COMPLETE`, `NOT_ENOUGH_PLAYERS`, `NO_VALID_PAIRING`, `ROUND_DUPLICATE`.',
    permission: 'round:manage',
    params: idParams,
    responses: [{ status: 201, description: 'Ronda generada con sus emparejamientos', schema: generatedRoundShape }],
    errors: [401, 403, 404, 409],
  },
  {
    method: 'patch',
    path: '/torneos/:id/estado',
    aliases: ['/tournaments/{id}/status'],
    tag: TAG.states,
    summary: 'Cambiar el estado del torneo',
    description:
      'El destino va en el cuerpo (`estado` o `status`) como nombre en español, código o número del 1 al 6. ' +
      'Una transición no permitida desde el estado actual responde 422 con `INVALID_STATE_TRANSITION`, y una que no cumple ' +
      `sus condiciones, 422 con \`STATE_PRECONDITION_FAILED\`. ${SCOPE_NOTE}`,
    permission: 'tournament:update',
    params: idParams,
    body: changeStateSchema,
    responses: [{ status: 200, description: 'Torneo con su nuevo estado', schema: tournamentShape }],
    errors: [400, 401, 403, 404, 422],
  },
  ...transitionOperations,
  {
    method: 'get',
    path: '/torneos/:id/historial-estados',
    aliases: ['/tournaments/{id}/status-history'],
    tag: TAG.states,
    summary: 'Historial de cambios de estado',
    description: 'Lo puede leer cualquier persona con sesión válida.',
    params: idParams,
    query: stateHistoryQuerySchema,
    responses: [{ status: 200, description: 'Lista paginada `{ data, meta }`', schema: lists.stateChanges }],
    errors: [401, 403, 404, 422],
  },
  {
    method: 'get',
    path: '/torneos/:id/resumen',
    aliases: ['/tournaments/{id}/summary'],
    tag: TAG.tournaments,
    summary: 'Resumen del torneo',
    description: 'Proyección de lectura del torneo. Lo puede leer cualquier persona con sesión válida.',
    params: idParams,
    responses: [{ status: 200, description: 'Resumen del torneo', schema: summaryShape }],
    errors: [401, 403, 404],
  },
  {
    method: 'get',
    path: '/torneos/:id/clasificacion',
    aliases: ['/tournaments/{id}/standings'],
    tag: TAG.reports,
    summary: 'Clasificación de un torneo',
    description: 'Las posiciones se calculan a partir de los resultados; no se guardan.',
    permission: 'report:read',
    params: idParams,
    query: tournamentStandingsQuerySchema,
    responses: [{ status: 200, description: 'Lista paginada `{ data, meta }`', schema: lists.standings }],
    errors: [401, 403, 404, 422],
  },
  {
    method: 'get',
    path: '/torneos/:id/desempates',
    aliases: ['/tournaments/{id}/tiebreaks'],
    tag: TAG.reports,
    summary: 'Desempates de un torneo',
    description: 'Valores de cada criterio de desempate por jugador, en el orden pedido.',
    permission: 'report:read',
    params: idParams,
    query: tournamentTiebreaksQuerySchema,
    responses: [{ status: 200, description: 'Desempates por jugador', schema: tiebreaksShape }],
    errors: [401, 403, 404, 422],
  },
];
