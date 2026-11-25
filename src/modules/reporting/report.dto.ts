import { resolveRating, type RatingPreference } from '../../domain/ratings/resolve.js';
import type { StandingRow } from '../../domain/reports/types.js';
import { fromDateOnly } from '../../shared/dates.js';
import type { PlayerProfile } from './report.repository.js';

// Datos públicos de un jugador en una clasificación: nunca contacto, nacimiento ni identificaciones (RN-07)
export interface StandingPlayerDto {
  id: string;
  fullName: string;
  clubCode: string | null;
  federation: string;
  rating: number | null;
}

export interface StandingEntryDto {
  position: number;
  points: number;
  tiebreaks: Record<string, number>;
  categoryId: string | null;
  player: StandingPlayerDto;
}

export interface TournamentStandingsPreview {
  tournament: {
    id: string;
    name: string;
    city: string | null;
    startDate: string;
    endDate: string;
    status: string;
  };
  podium: StandingEntryDto[];
}

export interface TiebreakEntryDto {
  position: number;
  playerId: string;
  fullName: string;
  points: number;
  tiebreaks: Record<string, number>;
}

// El rating que se muestra es el vigente según el sistema y ritmo del torneo (con su respaldo ordenado)
export function toStandingEntries(
  rows: readonly StandingRow[],
  profiles: readonly PlayerProfile[],
  preference: RatingPreference,
  asOf: Date,
): StandingEntryDto[] {
  const byId = new Map(profiles.map((profile) => [profile.id, profile]));
  return rows.map((row) => {
    const profile = byId.get(row.playerId);
    const rating = profile ? resolveRating(profile.ratings, preference, asOf, profile.legacyRating)?.value ?? null : null;
    return {
      position: row.position,
      points: row.points,
      tiebreaks: { ...row.tiebreaks },
      categoryId: row.categoryId,
      player: {
        id: row.playerId,
        fullName: profile?.fullName ?? '',
        clubCode: profile?.clubCode ?? null,
        federation: profile?.federation ?? '',
        rating,
      },
    };
  });
}

export function toTiebreakEntries(rows: readonly StandingRow[], profiles: readonly PlayerProfile[]): TiebreakEntryDto[] {
  const names = new Map(profiles.map((profile) => [profile.id, profile.fullName]));
  return rows.map((row) => ({
    position: row.position,
    playerId: row.playerId,
    fullName: names.get(row.playerId) ?? '',
    points: row.points,
    tiebreaks: { ...row.tiebreaks },
  }));
}

export function toTournamentPreview(
  tournament: { id: string; name: string; city: string | null; startDate: Date; endDate: Date; status: string },
  podium: StandingEntryDto[],
): TournamentStandingsPreview {
  return {
    tournament: {
      id: tournament.id,
      name: tournament.name,
      city: tournament.city,
      startDate: fromDateOnly(tournament.startDate),
      endDate: fromDateOnly(tournament.endDate),
      status: tournament.status,
    },
    podium,
  };
}
