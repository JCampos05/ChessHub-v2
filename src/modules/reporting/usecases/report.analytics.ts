import { resolveRating, type RatingPreference } from '../../../domain/ratings/resolve.js';
import type { AnalyticsInput, AnalyticsResult, HonorTournament } from '../../../domain/reports/analytics.js';
import type { StandingRow } from '../../../domain/reports/types.js';
import type { PlayedPairing } from '../../../domain/swiss/scores.js';
import { fromDateOnly } from '../../../shared/dates.js';
import { prisma } from '../../../lib/prisma.js';
import { computeReport } from '../report.compute.js';
import { rank } from './report.ranking.js';
import {
  reportRepository as repo,
  type PairingRow,
  type PlayerProfile,
  type RegistrationRow,
  type ScopedTournamentRow,
} from '../report.repository.js';
import { filteredTournamentWhere, isEmptyScope, type ReportScope, type TournamentFilters } from '../report.scope.js';

// Jugadores mostrados en el rendimiento: los de mejor resultado
export const PERFORMANCE_LIMIT = 20;

// El rating que cuenta en las distribuciones es el vigente, con la preferencia general y su respaldo ordenado
const CURRENT_RATING_PREFERENCE: RatingPreference = { system: 'FIDE', pace: 'STANDARD', stateCode: null };

export interface AnalyticsResponse extends Omit<AnalyticsResult, 'performance' | 'honor'> {
  tournaments: number;
  players: number;
  performance: Array<AnalyticsResult['performance'][number] & { fullName: string }>;
  honor: Array<{
    tournamentId: string;
    categoryId: string;
    podium: Array<{ playerId: string; fullName: string; position: number; points: number }>;
  }>;
  // Solo cuando se pide un torneo concreto; es una estimación y no se guarda
  eloEstimate: EloEstimate | null;
}

export interface EloEstimate {
  tournamentId: string;
  estimated: true;
  // Fecha con la que se tomó el rating de cada jugador: el inicio del torneo
  ratingAsOf: string;
  unratedPlayers: number;
  players: Array<{
    playerId: string;
    fullName: string;
    rating: number | null;
    kFactor: number;
    estimatedChange: number | null;
    ratedGames: number;
    unratedGames: number;
  }>;
}

const toPlayed = (row: PairingRow): PlayedPairing => ({
  roundNumber: row.roundNumber,
  whiteId: row.whitePlayerId,
  blackId: row.blackPlayerId,
  result: row.result,
});

// Categoría de cada jugador por torneo; con dos inscripciones cuenta la activa
function categoriesByTournament(registrations: readonly RegistrationRow[]): Map<string, Map<string, string>> {
  const result = new Map<string, Map<string, string>>();
  const ordered = [...registrations].sort((a, b) => Number(a.status !== 'ACTIVE') - Number(b.status !== 'ACTIVE'));
  for (const registration of ordered) {
    const players = result.get(registration.tournamentId) ?? new Map<string, string>();
    if (!players.has(registration.playerId)) players.set(registration.playerId, registration.categoryId);
    result.set(registration.tournamentId, players);
  }
  return result;
}

// Clasificación de los torneos finalizados para el cuadro de honor: la copia final y, si falta, la derivada
async function finishedStandings(
  tournaments: readonly ScopedTournamentRow[],
  registrations: readonly RegistrationRow[],
): Promise<HonorTournament[]> {
  const finished = tournaments.filter((tournament) => tournament.status === 'FINISHED');
  const frozen = await repo.loadFinalStandingsOf(prisma, finished.map((tournament) => tournament.id));
  const categories = categoriesByTournament(registrations);

  const honor: HonorTournament[] = [];
  for (const tournament of finished) {
    const own = frozen.filter((row) => row.tournamentId === tournament.id);
    let standings: StandingRow[];
    if (own.length > 0) {
      const byPlayer = categories.get(tournament.id) ?? new Map<string, string>();
      standings = own.map((row) => ({
        playerId: row.playerId,
        position: row.position,
        points: row.points,
        tiebreaks: row.tiebreaks,
        categoryId: byPlayer.get(row.playerId) ?? null,
      }));
    } else {
      standings = await rank(tournament, {});
    }
    honor.push({ tournamentId: tournament.id, status: tournament.status, standings });
  }
  return honor;
}

function eloEstimate(
  tournament: ScopedTournamentRow,
  registrations: readonly RegistrationRow[],
  pairings: readonly PairingRow[],
  profiles: ReadonlyMap<string, PlayerProfile>,
) {
  const preference: RatingPreference = {
    system: tournament.ratingSystem,
    pace: tournament.ratingPace,
    stateCode: tournament.ratingStateCode,
  };
  const ids = new Set<string>();
  for (const registration of registrations) if (registration.status === 'ACTIVE') ids.add(registration.playerId);
  for (const pairing of pairings) {
    ids.add(pairing.whitePlayerId);
    if (pairing.blackPlayerId !== null) ids.add(pairing.blackPlayerId);
  }

  const players = [...ids].map((id) => {
    const profile = profiles.get(id);
    // El rating es el vigente a la fecha de inicio, aunque después se hayan cargado versiones nuevas
    const rating = profile ? resolveRating(profile.ratings, preference, tournament.startDate, profile.legacyRating)?.value ?? null : null;
    return { id, rating, kFactor: profile?.kFactor ?? null };
  });
  return { players, history: pairings.map(toPlayed) };
}

// Agregados de los torneos del alcance (o de uno concreto) con los filtros pedidos. Un alcance vacío da ceros
export async function analyticsReport(scope: ReportScope, filters: TournamentFilters): Promise<AnalyticsResponse> {
  const tournaments = isEmptyScope(scope) ? [] : await repo.findTournaments(prisma, filteredTournamentWhere(scope, filters));
  const ids = tournaments.map((tournament) => tournament.id);

  const registrations = await repo.loadRegistrations(prisma, ids, filters.categoriaId);
  let pairings = await repo.loadPairings(prisma, ids);
  if (filters.categoriaId !== undefined) {
    const inCategory = new Set(registrations.map((registration) => `${registration.tournamentId}|${registration.playerId}`));
    pairings = pairings.filter((pairing) => inCategory.has(`${pairing.tournamentId}|${pairing.whitePlayerId}`));
  }

  const playerIds = new Set<string>(registrations.map((registration) => registration.playerId));
  for (const pairing of pairings) {
    playerIds.add(pairing.whitePlayerId);
    if (pairing.blackPlayerId !== null) playerIds.add(pairing.blackPlayerId);
  }
  const profiles = new Map((await repo.loadPlayerProfiles(prisma, [...playerIds])).map((profile) => [profile.id, profile]));

  // Cada jugador cuenta una vez aunque esté inscrito en varios torneos
  const activeIds = new Set(registrations.filter((registration) => registration.status === 'ACTIVE').map((r) => r.playerId));
  const now = new Date();
  const players = [...activeIds].flatMap((id) => {
    const profile = profiles.get(id);
    if (!profile) return [];
    const rating = resolveRating(profile.ratings, CURRENT_RATING_PREFERENCE, now, profile.legacyRating)?.value ?? null;
    return [{ id, clubCode: profile.clubCode, federation: profile.federation, rating }];
  });

  const input: AnalyticsInput = {
    players,
    games: pairings
      .filter((pairing) => pairing.blackPlayerId !== null)
      .map((pairing) => ({
        tournamentId: pairing.tournamentId,
        roundNumber: pairing.roundNumber,
        result: pairing.result,
        roundStartedAt: pairing.roundStartedAt,
        playedAt: pairing.playedAt,
      })),
    registrations: registrations.map((registration) => ({
      tournamentId: registration.tournamentId,
      categoryId: registration.categoryId,
      playerId: registration.playerId,
      status: registration.status,
    })),
    history: pairings.map(toPlayed),
    tournaments: await finishedStandings(tournaments, registrations),
  };

  const result = await computeReport('analytics', input);
  const nameOf = (playerId: string) => profiles.get(playerId)?.fullName ?? '';

  let estimate: EloEstimate | null = null;
  const single = scope.kind === 'tournament' ? tournaments[0] : undefined;
  if (single) {
    const eloInput = eloEstimate(single, registrations, pairings, profiles);
    const changes = await computeReport('elo', eloInput);
    estimate = {
      tournamentId: single.id,
      estimated: true,
      ratingAsOf: fromDateOnly(single.startDate),
      unratedPlayers: changes.filter((change) => change.rating === null).length,
      players: changes.map((change) => ({
        playerId: change.playerId,
        fullName: nameOf(change.playerId),
        rating: change.rating,
        kFactor: change.kFactor,
        estimatedChange: change.change,
        ratedGames: change.ratedGames,
        unratedGames: change.unratedGames,
      })),
    };
  }

  return {
    ...result,
    tournaments: tournaments.length,
    players: players.length,
    performance: result.performance.slice(0, PERFORMANCE_LIMIT).map((row) => ({ ...row, fullName: nameOf(row.playerId) })),
    honor: result.honor.map((entry) => ({
      ...entry,
      podium: entry.podium.map((row) => ({ ...row, fullName: nameOf(row.playerId) })),
    })),
    eloEstimate: estimate,
  };
}
