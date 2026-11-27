import type { RatingPreference } from '../../../domain/ratings/resolve.js';
import { renumberWithinCategory } from '../../../domain/reports/standings-report.js';
import type { StandingRow } from '../../../domain/reports/types.js';
import type { TiebreakCriterion } from '../../../domain/tiebreaks/criteria.js';
import { cache, STANDINGS_CACHE_RESOURCE } from '../../../lib/cache.js';
import { prisma } from '../../../lib/prisma.js';
import { computeReport } from '../report.compute.js';
import { toStandingEntries } from '../report.dto.js';
import { reportRepository as repo } from '../report.repository.js';

// Lo que hace falta de un torneo para clasificarlo y mostrar el rating con su preferencia
export interface RankedTournament {
  id: string;
  status: string;
  ratingSystem: RatingPreference['system'];
  ratingPace: RatingPreference['pace'];
  ratingStateCode: string | null;
}

export interface RankOptions {
  categoriaId?: string | undefined;
  desempates?: TiebreakCriterion[] | undefined;
}

// La copia congelada al finalizar el torneo; null si no existe (torneos anteriores a la copia o sin jugadores)
async function frozenRows(tournamentId: string, categoriaId: string | undefined): Promise<StandingRow[] | null> {
  const frozen = await repo.loadFinalStandings(prisma, tournamentId);
  if (frozen.length === 0) return null;

  const categories = await repo.loadCategoryByPlayer(prisma, tournamentId);
  const rows = frozen.map((row) => ({ ...row, categoryId: categories.get(row.playerId) ?? null }));
  return categoriaId === undefined ? rows : renumberWithinCategory(rows, categoriaId);
}

async function liveRows(tournamentId: string, { categoriaId, desempates }: RankOptions): Promise<StandingRow[]> {
  const input = await repo.loadStandingsInput(prisma, tournamentId);
  return computeReport('standings', { ...input, order: desempates, categoryId: categoriaId });
}

// Clasificación de un torneo. Un torneo finalizado se sirve de su copia (no cambia, no necesita caché), salvo que se
// pida otro orden de desempates. Un torneo en curso se deriva de los resultados y se guarda en caché hasta el
// siguiente cambio auditado, que la invalida
export async function rank(tournament: RankedTournament, options: RankOptions): Promise<StandingRow[]> {
  if (tournament.status === 'FINISHED') {
    if (options.desempates === undefined) {
      const frozen = await frozenRows(tournament.id, options.categoriaId);
      if (frozen !== null) return frozen;
    }
    return liveRows(tournament.id, options);
  }
  return cache.getOrLoad(
    STANDINGS_CACHE_RESOURCE,
    { tournamentId: tournament.id, categoriaId: options.categoriaId ?? null, desempates: options.desempates ?? null },
    () => liveRows(tournament.id, options),
  );
}

export const preferenceOf = (tournament: RankedTournament): RatingPreference => ({
  system: tournament.ratingSystem,
  pace: tournament.ratingPace,
  stateCode: tournament.ratingStateCode,
});

export async function entriesOf(tournament: RankedTournament, rows: readonly StandingRow[]) {
  const profiles = await repo.loadPlayerProfiles(prisma, rows.map((row) => row.playerId));
  return toStandingEntries(rows, profiles, preferenceOf(tournament), new Date());
}
