import { z, type ZodType } from 'zod';
import type { TagDef } from '../../../domain/openapi/types.js';

// Un tag por módulo, en español y en el orden en que se muestran en la interfaz.
export const TAG = {
  auth: 'Autenticación',
  players: 'Jugadores',
  ratings: 'Ratings',
  categories: 'Categorías',
  tournaments: 'Torneos',
  states: 'Estados',
  registrations: 'Inscripciones',
  rounds: 'Rondas',
  pairings: 'Emparejamientos',
  games: 'Partidas',
  notifications: 'Notificaciones',
  audit: 'Auditoría',
  events: 'Eventos',
  reports: 'Reportes',
  health: 'Salud',
} as const;

export const TAG_DEFS: readonly TagDef[] = [
  { name: TAG.auth, description: 'Registro, inicio y cierre de sesión, y renovación del token' },
  { name: TAG.players, description: 'Alta, consulta y actualización de jugadores' },
  { name: TAG.ratings, description: 'Ratings vigentes e historial de cada jugador' },
  { name: TAG.categories, description: 'Categorías de competencia y sus reglas de elegibilidad' },
  { name: TAG.tournaments, description: 'Alta, consulta y configuración de torneos' },
  { name: TAG.states, description: 'Ciclo de vida del torneo: transiciones de estado e historial' },
  { name: TAG.registrations, description: 'Inscripciones de jugadores en las categorías de un torneo' },
  { name: TAG.rounds, description: 'Rondas de un torneo' },
  { name: TAG.pairings, description: 'Emparejamientos de cada ronda' },
  { name: TAG.games, description: 'Partidas y registro de resultados' },
  { name: TAG.notifications, description: 'Bandeja de notificaciones de la persona usuaria' },
  { name: TAG.audit, description: 'Bitácora de operaciones' },
  { name: TAG.events, description: 'Eventos de dominio registrados' },
  { name: TAG.reports, description: 'Clasificación, analítica, balance y exportaciones' },
  { name: TAG.health, description: 'Estado del servicio' },
];

// Parámetro de ruta más común: el identificador del recurso.
export const idParams = z.object({ id: z.uuid().describe('Identificador del recurso') });

// Listas paginadas: `{ data, meta }` (ver contratos de la API).
export function listEnvelope<T extends ZodType>(item: T) {
  return z.object({
    data: z.array(item),
    meta: z.object({
      page: z.number().int(),
      limit: z.number().int(),
      total: z.number().int(),
      totalPages: z.number().int(),
    }),
  });
}
