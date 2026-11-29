import type { OperationDef } from '../../../domain/openapi/types.js';
import { createPlayerSchema, listPlayersQuerySchema, updatePlayerSchema } from '../../players/player.schemas.js';
import { idParams, TAG } from './common.js';
import { lists, playerShape } from './shapes.js';

const NAME_ALIASES = 'El nombre completo también se acepta como `fullname`, `name` o `nombre`.';

export const playerOperations: OperationDef[] = [
  {
    method: 'get',
    path: '/jugadores',
    aliases: ['/players'],
    tag: TAG.players,
    summary: 'Listar jugadores',
    description:
      'Listado paginado con búsqueda y filtros. Por omisión excluye a los jugadores dados de baja; ' +
      '`includeInactive=true` los incluye. Los valores múltiples se separan con coma (`status=ACTIVE,PENDING`). ' +
      'El teléfono y los datos de contacto solo se devuelven a quien tiene permiso sobre el jugador.',
    query: listPlayersQuerySchema,
    responses: [{ status: 200, description: 'Lista paginada `{ data, meta }`', schema: lists.players }],
    errors: [401, 403, 422],
  },
  {
    method: 'post',
    path: '/jugadores',
    aliases: ['/players'],
    tag: TAG.players,
    summary: 'Crear un jugador',
    description:
      'Disponible para cualquier persona con sesión válida. ' +
      `${NAME_ALIASES} Otros alias: \`fechaNacimiento\`, \`sexo\`, \`club\`, \`rating\` e \`idFide\`. ` +
      'Código de error: `PLAYER_DUPLICATE`.',
    body: createPlayerSchema,
    responses: [{ status: 201, description: 'Jugador creado', schema: playerShape }],
    errors: [400, 401, 403, 409],
  },
  {
    method: 'get',
    path: '/jugadores/:id',
    aliases: ['/players/{id}'],
    tag: TAG.players,
    summary: 'Consultar un jugador',
    description: 'Un identificador inexistente o mal formado responde 404.',
    params: idParams,
    responses: [{ status: 200, description: 'Jugador', schema: playerShape }],
    errors: [401, 403, 404],
  },
  {
    method: 'patch',
    path: '/jugadores/:id',
    aliases: ['/players/{id}'],
    tag: TAG.players,
    summary: 'Actualizar un jugador',
    description:
      'Actualización parcial; los campos opcionales aceptan `null` para borrar el valor. ' +
      'El permiso se evalúa según los campos enviados: el perfil exige `player:manage` y el rating (`ratingElo`, `kFactor`) exige `rating:update`. ' +
      `${NAME_ALIASES} Código de error: \`PLAYER_DUPLICATE\`.`,
    permission: 'player:manage',
    params: idParams,
    body: updatePlayerSchema,
    responses: [{ status: 200, description: 'Jugador actualizado', schema: playerShape }],
    errors: [400, 401, 403, 404, 409],
  },
  {
    method: 'delete',
    path: '/jugadores/:id',
    aliases: ['/players/{id}'],
    tag: TAG.players,
    summary: 'Dar de baja a un jugador',
    description: 'Baja lógica: el jugador conserva su historial y deja de aparecer en los listados.',
    permission: 'player:manage',
    params: idParams,
    responses: [{ status: 200, description: 'Jugador dado de baja', schema: playerShape }],
    errors: [401, 403, 404],
  },
];
