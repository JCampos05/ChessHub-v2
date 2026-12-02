import type { Permission } from '../../src/domain/permissions/catalog.js';

// Clasificación de autorización de cada operación protegida de la API. Es la fuente de la matriz BOLA:
// una operación nueva sin clasificar hace fallar la prueba de guarda de `bola-matrix.test.ts`.
//
//  tournament         permiso + ámbito del torneo al que pertenece el recurso de la ruta (:id)
//  tournament-body    el torneo viaja en el cuerpo (`tournamentId`); el servicio comprueba permiso y ámbito
//  global-permission  permiso sin ámbito de torneo (catálogo, jugadores, ratings, creación de torneos)
//  scoped-list        listado que solo devuelve lo que el ámbito del usuario alcanza
//  own                recurso de la propia cuenta; el ajeno responde 404 o no existe como ruta
//  federation         solo ámbito de federación
//  public-read        lectura abierta a cualquier usuario autenticado (datos públicos del torneo)
//  any-user           escritura abierta a cualquier usuario autenticado por diseño
//  report             reportes: permiso de lectura y ámbito por torneo o filtrado por ámbito
export type RouteKind =
  | 'tournament'
  | 'tournament-body'
  | 'global-permission'
  | 'scoped-list'
  | 'own'
  | 'federation'
  | 'public-read'
  | 'any-user'
  | 'report';

export interface RouteClass {
  kind: RouteKind;
  /** Debe coincidir con el permiso que declara el registro de la documentación */
  permission?: Permission;
  note?: string;
}

const publicRead: RouteClass = { kind: 'public-read' };
const own: RouteClass = { kind: 'own' };
const on = (permission: Permission, note?: string): RouteClass => ({ kind: 'tournament', permission, ...(note ? { note } : {}) });
const global = (permission: Permission, note?: string): RouteClass => ({
  kind: 'global-permission',
  permission,
  ...(note ? { note } : {}),
});
const body = (permission: Permission): RouteClass => ({ kind: 'tournament-body', permission });
const report = (permission: Permission): RouteClass => ({ kind: 'report', permission });

export const STATE_TRANSITION_NAMES = [
  'convocatoria',
  'inscripciones_cerradas',
  'en_juego',
  'ronda_en_curso',
  'finalizado',
  'cancelado',
] as const;

// Clave: `MÉTODO /ruta` con la ruta canónica del registro de la documentación
export const CLASSIFICATION: Readonly<Record<string, RouteClass>> = {
  // Cuenta propia
  'GET /auth/me': own,
  'POST /auth/logout': own,

  // Jugadores y ratings
  'GET /jugadores': publicRead,
  'POST /jugadores': { kind: 'any-user', note: 'Cualquier usuario autenticado puede dar de alta un jugador' },
  'GET /jugadores/:id': publicRead,
  'PATCH /jugadores/:id': global('player:manage', 'El rating y el factor K piden rating:update (H-03)'),
  'DELETE /jugadores/:id': global('player:manage', 'La respuesta no debe incluir datos de contacto (H-03)'),
  'GET /jugadores/:id/ratings': publicRead,
  'POST /jugadores/:id/ratings': global('rating:update'),

  // Categorías
  'GET /categorias': publicRead,
  'POST /categorias': global('catalog:manage'),
  'GET /categorias/:id': publicRead,
  'PATCH /categorias/:id': global('catalog:manage'),
  'DELETE /categorias/:id': global('catalog:manage'),

  // Torneos
  'GET /torneos': publicRead,
  'POST /torneos': global('tournament:create', 'Alta de un torneo: aún no hay torneo al que acotar el ámbito'),
  'GET /torneos/:id': publicRead,
  'PATCH /torneos/:id': on('tournament:update'),
  'DELETE /torneos/:id': on('tournament:update'),
  'GET /torneos/:id/categorias': publicRead,
  'PUT /torneos/:id/categorias/:categoryId': on('tournament:update'),
  'DELETE /torneos/:id/categorias/:categoryId': on('tournament:update'),
  'POST /torneos/:id/rondas/generar': on('round:manage'),
  'PATCH /torneos/:id/estado': on('tournament:update'),
  ...Object.fromEntries(STATE_TRANSITION_NAMES.map((name) => [`PATCH /torneos/:id/${name}`, on('tournament:update')])),
  'GET /torneos/:id/historial-estados': publicRead,
  'GET /torneos/:id/resumen': publicRead,
  'GET /torneos/:id/clasificacion': report('report:read'),
  'GET /torneos/:id/desempates': report('report:read'),

  // Inscripciones y pagos
  'POST /torneos/:id/inscripciones': on('registration:manage'),
  'GET /torneos/:id/inscripciones': on('registration:manage'),
  'DELETE /torneos/:id/inscripciones/:registrationId': on('registration:manage'),
  'PATCH /torneos/:id/inscripciones/:registrationId/pago': on('payment:confirm'),

  // Rondas
  'GET /rondas': publicRead,
  'POST /rondas': body('round:manage'),
  'GET /rondas/:id': publicRead,
  'PATCH /rondas/:id': on('round:manage'),
  'DELETE /rondas/:id': on('round:manage'),

  // Emparejamientos
  'GET /emparejamientos': publicRead,
  'POST /emparejamientos': body('round:manage'),
  'GET /emparejamientos/:id': publicRead,
  'PATCH /emparejamientos/:id': on('round:manage'),
  'DELETE /emparejamientos/:id': on('round:manage'),

  // Partidas y resultados
  'GET /partidas': publicRead,
  'POST /partidas': body('game:manage'),
  'GET /partidas/pendientes': { kind: 'scoped-list', permission: 'game:manage' },
  'PUT /partidas/:id/resultado': on('game:manage'),
  'PATCH /partidas/:id/resultado': on('game:manage'),
  'GET /partidas/:id/historial-resultados': { kind: 'public-read', note: 'Expone changedById (H-04)' },
  'GET /partidas/:id': publicRead,
  'PATCH /partidas/:id': on('game:manage'),
  'DELETE /partidas/:id': on('game:manage'),

  // Notificaciones: siempre de la cuenta que pide
  'GET /notificaciones': own,
  'GET /notificaciones/unread-count': own,
  'PATCH /notificaciones/leer-todas': own,
  'PATCH /notificaciones/:id/leida': own,

  // Auditoría y eventos
  'GET /audit-logs': { kind: 'federation', permission: 'audit:read' },
  'GET /eventos': { kind: 'federation', permission: 'audit:read' },

  // Reportes
  'GET /reportes/clasificacion': report('report:read'),
  'GET /reportes/analitica': report('report:read'),
  'GET /reportes/balance': report('report:balance'),
  'GET /reportes/exportar/excel': report('report:read'),
  'GET /reportes/exportar/pdf': report('report:read'),
};
