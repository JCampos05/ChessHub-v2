// Agregaciones estadísticas de los reportes
import type { GameOutcome, PlayedPairing } from '../swiss/scores.js';
import { renumberWithinCategory } from './standings-report.js';
import type { StandingRow } from './types.js';

export interface AnalyticsPlayer {
  id: string;
  clubCode: string | null;
  federation: string;
  // Rating vigente ya resuelto por quien carga los datos; null si el jugador no tiene
  rating: number | null;
}

export interface AnalyticsGame {
  tournamentId: string;
  roundNumber: number;
  result: GameOutcome;
  roundStartedAt: Date | null;
  playedAt: Date | null;
}

export interface AnalyticsRegistration {
  tournamentId: string;
  categoryId: string;
  playerId: string;
  status: 'ACTIVE' | 'CANCELLED';
}

const MINUTE_MS = 60_000;
export const RATING_BUCKET_SIZE = 200;

const roundToOneDecimal = (value: number): number => Math.round(value * 10) / 10;

function countBy<T>(rows: readonly T[], keyOf: (row: T) => string | null): Map<string | null, number> {
  const counts = new Map<string | null, number>();
  for (const row of rows) {
    const key = keyOf(row);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

// Mayor cantidad primero; a igual cantidad, por nombre y con sin valor al final
function sortedCounts(counts: Map<string | null, number>): Array<{ key: string | null; count: number }> {
  return [...counts]
    .map(([key, count]) => ({ key, count }))
    .sort((a, b) => {
      if (b.count !== a.count) return b.count - a.count;
      if (a.key === null) return b.key === null ? 0 : 1;
      if (b.key === null) return -1;
      return a.key.localeCompare(b.key);
    });
}

export function playersByClub(players: readonly AnalyticsPlayer[]): Array<{ club: string | null; count: number }> {
  return sortedCounts(countBy(players, (player) => player.clubCode)).map(({ key, count }) => ({ club: key, count }));
}

export function playersByFederation(players: readonly AnalyticsPlayer[]): Array<{ federation: string; count: number }> {
  return sortedCounts(countBy(players, (player) => player.federation)).map(({ key, count }) => ({
    federation: key ?? '',
    count,
  }));
}

export interface RatingBucket {
  from: number;
  to: number;
  count: number;
}

// Distribuciones de 200 puntos (1400-1599…) solo con las que tienen jugadores, de menor a mayor
export function ratingDistribution(players: readonly AnalyticsPlayer[]): { buckets: RatingBucket[]; unrated: number } {
  const counts = new Map<number, number>();
  let unrated = 0;
  for (const player of players) {
    if (player.rating === null) {
      unrated += 1;
      continue;
    }
    const from = Math.floor(player.rating / RATING_BUCKET_SIZE) * RATING_BUCKET_SIZE;
    counts.set(from, (counts.get(from) ?? 0) + 1);
  }
  const buckets = [...counts]
    .sort(([a], [b]) => a - b)
    .map(([from, count]) => ({ from, to: from + RATING_BUCKET_SIZE - 1, count }));
  return { buckets, unrated };
}

export interface ResultsSplit {
  whiteWins: number;
  blackWins: number;
  draws: number;
  pending: number;
  // Partidas con resultado (todo menos las pendientes)
  played: number;
}

export function resultsSplit(games: readonly AnalyticsGame[]): ResultsSplit {
  const split: ResultsSplit = { whiteWins: 0, blackWins: 0, draws: 0, pending: 0, played: 0 };
  for (const { result } of games) {
    if (result === 'WHITE_WINS') split.whiteWins += 1;
    else if (result === 'BLACK_WINS') split.blackWins += 1;
    else if (result === 'DRAW') split.draws += 1;
    else split.pending += 1;
  }
  split.played = split.whiteWins + split.blackWins + split.draws;
  return split;
}

// Agrupa por número de ronda aunque las partidas sean de varios torneos
export function gamesPerRound(games: readonly AnalyticsGame[]): Array<{ roundNumber: number; games: number; played: number }> {
  const rounds = new Map<number, { games: number; played: number }>();
  for (const { roundNumber, result } of games) {
    const entry = rounds.get(roundNumber) ?? { games: 0, played: 0 };
    entry.games += 1;
    if (result !== 'PENDING') entry.played += 1;
    rounds.set(roundNumber, entry);
  }
  return [...rounds].sort(([a], [b]) => a - b).map(([roundNumber, entry]) => ({ roundNumber, ...entry }));
}

// Minutos entre el inicio de la ronda y la fecha de la partida; solo cuentan las que tienen ambos datos en orden
export function averageGameDuration(games: readonly AnalyticsGame[]): { averageMinutes: number | null; games: number } {
  const minutes: number[] = [];
  for (const { roundStartedAt, playedAt } of games) {
    if (roundStartedAt === null || playedAt === null) continue;
    const elapsed = playedAt.getTime() - roundStartedAt.getTime();
    if (elapsed >= 0) minutes.push(elapsed / MINUTE_MS);
  }
  if (minutes.length === 0) return { averageMinutes: null, games: 0 };
  const total = minutes.reduce((sum, value) => sum + value, 0);
  return { averageMinutes: roundToOneDecimal(total / minutes.length), games: minutes.length };
}

export interface PlayerPerformance {
  playerId: string;
  // Partidas con resultado más los descansos (que cuentan como partida y punto completo)
  games: number;
  points: number;
  // Puntos entre partidas, de 0 a 100 con un decimal; 0 si no hay partidas
  percentage: number;
}

// Rendimiento de cada jugador que aparece en el historial; por puntos, luego porcentaje y luego identificador
export function playerPerformance(history: readonly PlayedPairing[]): PlayerPerformance[] {
  const totals = new Map<string, { games: number; points: number }>();
  const of = (id: string) => {
    const existing = totals.get(id);
    if (existing) return existing;
    const created = { games: 0, points: 0 };
    totals.set(id, created);
    return created;
  };

  for (const pairing of history) {
    const white = of(pairing.whiteId);
    if (pairing.blackId === null) {
      white.games += 1;
      white.points += 1;
      continue;
    }
    const black = of(pairing.blackId);
    if (pairing.result === 'PENDING') continue;

    white.games += 1;
    black.games += 1;
    if (pairing.result === 'WHITE_WINS') white.points += 1;
    else if (pairing.result === 'BLACK_WINS') black.points += 1;
    else {
      white.points += 0.5;
      black.points += 0.5;
    }
  }

  return [...totals]
    .map(([playerId, { games, points }]) => ({
      playerId,
      games,
      points,
      percentage: games === 0 ? 0 : roundToOneDecimal((points / games) * 100),
    }))
    .sort((a, b) => b.points - a.points || b.percentage - a.percentage || a.playerId.localeCompare(b.playerId));
}

export interface HonorTournament {
  tournamentId: string;
  status: string;
  standings: readonly StandingRow[];
}

export interface HonorEntry {
  tournamentId: string;
  categoryId: string;
  podium: Array<{ playerId: string; position: number; points: number }>;
}

const PODIUM_LIMIT = 3;

// Los tres primeros de cada categoría de cada torneo finalizado; quien comparte posición dentro del podio también entra
export function honorRoll(tournaments: readonly HonorTournament[]): HonorEntry[] {
  const entries: HonorEntry[] = [];
  for (const tournament of tournaments) {
    if (tournament.status !== 'FINISHED') continue;

    const ordered = [...tournament.standings].sort((a, b) => a.position - b.position);
    const categories = new Set(ordered.flatMap((row) => (row.categoryId === null ? [] : [row.categoryId])));
    for (const categoryId of categories) {
      const podium = renumberWithinCategory(ordered, categoryId)
        .filter((row) => row.position <= PODIUM_LIMIT)
        .map(({ playerId, position, points }) => ({ playerId, position, points }));
      entries.push({ tournamentId: tournament.tournamentId, categoryId, podium });
    }
  }
  return entries.sort(
    (a, b) => a.tournamentId.localeCompare(b.tournamentId) || a.categoryId.localeCompare(b.categoryId),
  );
}

export interface RegistrationCount {
  tournamentId: string;
  categoryId: string;
  active: number;
  cancelled: number;
}

export function registrationsByCategory(registrations: readonly AnalyticsRegistration[]): RegistrationCount[] {
  const groups = new Map<string, RegistrationCount>();
  for (const { tournamentId, categoryId, status } of registrations) {
    const key = `${tournamentId}|${categoryId}`;
    const entry = groups.get(key) ?? { tournamentId, categoryId, active: 0, cancelled: 0 };
    if (status === 'ACTIVE') entry.active += 1;
    else entry.cancelled += 1;
    groups.set(key, entry);
  }
  return [...groups.values()].sort(
    (a, b) => a.tournamentId.localeCompare(b.tournamentId) || a.categoryId.localeCompare(b.categoryId),
  );
}

export interface AnalyticsInput {
  players: readonly AnalyticsPlayer[];
  games: readonly AnalyticsGame[];
  registrations: readonly AnalyticsRegistration[];
  // Mesas de los torneos del alcance, para el rendimiento por jugador
  history: readonly PlayedPairing[];
  // Clasificación de cada torneo del alcance, para el cuadro de honor
  tournaments: readonly HonorTournament[];
}

export interface AnalyticsResult {
  clubs: ReturnType<typeof playersByClub>;
  federations: ReturnType<typeof playersByFederation>;
  ratings: ReturnType<typeof ratingDistribution>;
  results: ResultsSplit;
  rounds: ReturnType<typeof gamesPerRound>;
  duration: ReturnType<typeof averageGameDuration>;
  registrations: RegistrationCount[];
  performance: PlayerPerformance[];
  honor: HonorEntry[];
}

// Todas las agregaciones de la analítica en un solo cálculo: es lo que ejecuta el hilo de trabajo
export function buildAnalytics(input: AnalyticsInput): AnalyticsResult {
  return {
    clubs: playersByClub(input.players),
    federations: playersByFederation(input.players),
    ratings: ratingDistribution(input.players),
    results: resultsSplit(input.games),
    rounds: gamesPerRound(input.games),
    duration: averageGameDuration(input.games),
    registrations: registrationsByCategory(input.registrations),
    performance: playerPerformance(input.history),
    honor: honorRoll(input.tournaments),
  };
}
