import { nameKey } from '../src/domain/name-matching/name-key.js';
import { normalizeName } from '../src/domain/name-matching/normalize.js';

// Datos ficticios para las pruebas de carga. La generación es determinista:
// el mismo número produce siempre la misma fila, con el mismo identificador, y por eso la carga
// se puede repetir sin duplicar.

export const LOAD_TOURNAMENTS = 200;
export const LOAD_PLAYERS = 5_000;
export const LOAD_READER_EMAIL = 'k6@chesshub.local';

const PLAYERS_EPOCH = Date.UTC(1960, 0, 1);
const TOURNAMENTS_EPOCH = Date.UTC(2027, 0, 1);
const DAY_MS = 86_400_000;

const TOURNAMENT_STATUSES = ['REGISTRATION_OPEN', 'REGISTRATION_CLOSED', 'FINISHED', 'CANCELLED'] as const;

// Un prefijo por tipo de fila evita que un jugador y un torneo compartan identificador
const loadId = (kind: '7000' | '7001', index: number): string =>
  `00000000-0000-${kind}-8000-${index.toString(16).padStart(12, '0')}`;

const addDays = (epoch: number, days: number): Date => new Date(epoch + days * DAY_MS);

const range = (count: number): number[] => Array.from({ length: count }, (_, index) => index + 1);

export function buildLoadPlayers(count: number = LOAD_PLAYERS) {
  return range(count).map((i) => {
    const fullName = `Jugador de Carga ${String(i).padStart(5, '0')}`;
    return {
      id: loadId('7000', i),
      fullName,
      normalizedName: normalizeName(fullName),
      nameKey: nameKey(fullName),
      birthDate: addDays(PLAYERS_EPOCH, (i * 7) % 20_000),
      clubCode: `CARGA${String(i % 50).padStart(2, '0')}`,
      status: i % 20 === 0 ? ('INACTIVE' as const) : ('ACTIVE' as const),
      ratingElo: 800 + ((i * 37) % 20_000) / 10,
    };
  });
}

export function buildLoadTournaments(count: number = LOAD_TOURNAMENTS) {
  return range(count).map((i) => {
    const number = String(i).padStart(3, '0');
    const start = addDays(TOURNAMENTS_EPOCH, i % 365);
    return {
      id: loadId('7001', i),
      name: `Torneo de Carga ${number}`,
      city: `Ciudad Ficticia ${String(i % 20).padStart(2, '0')}`,
      venue: `Sede de Carga ${number}`,
      startDate: start,
      endDate: addDays(start.getTime(), 1),
      status: TOURNAMENT_STATUSES[i % TOURNAMENT_STATUSES.length] ?? 'REGISTRATION_OPEN',
    };
  });
}

// Los datos de carga nunca entran en una base de producción
export function assertLoadAllowed(nodeEnv: string | undefined): void {
  if (nodeEnv === 'production') {
    throw new Error('La carga de datos ficticios no se ejecuta con NODE_ENV=production');
  }
}
