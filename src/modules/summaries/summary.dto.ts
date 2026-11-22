import type { TournamentSummary } from '../../generated/prisma/client.js';

// Datos agregados del torneo: solo conteos, sin personas
export interface SummaryDto {
  tournamentId: string;
  registrations: number;
  roundsGenerated: number;
  roundsFinished: number;
  gamesPlayed: number;
  gamesPending: number;
  lastEventAt: string | null;
  updatedAt: string;
}

export const toSummaryDto = (row: TournamentSummary): SummaryDto => ({
  tournamentId: row.tournamentId,
  registrations: row.registrationsActive,
  roundsGenerated: row.roundsGenerated,
  roundsFinished: row.roundsFinished,
  gamesPlayed: row.gamesPlayed,
  gamesPending: row.gamesPending,
  lastEventAt: row.lastEventAt?.toISOString() ?? null,
  updatedAt: row.updatedAt.toISOString(),
});
