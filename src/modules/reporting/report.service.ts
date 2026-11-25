import type { RatingPreference } from '../../domain/ratings/resolve.js';
import { renumberWithinCategory } from '../../domain/reports/standings-report.js';
import type { StandingRow } from '../../domain/reports/types.js';
import { DEFAULT_TIEBREAK_ORDER, TIEBREAK_CRITERIA, type TiebreakCriterion } from '../../domain/tiebreaks/criteria.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { prisma } from '../../lib/prisma.js';
import { paginate, toSkipTake } from '../../shared/pagination.js';
import { toStandingEntries, toTiebreakEntries, toTournamentPreview } from './report.dto.js';
import { computeReport } from './report.compute.js';
import { reportRepository as repo } from './report.repository.js';
import { isEmptyScope, resolveScope, scopeTournamentWhere } from './report.scope.js';
import type { StandingsQuery, TournamentStandingsQuery, TournamentTiebreaksQuery } from './report.schemas.js';

// Lo que hace falta de un torneo para clasificarlo y mostrar el rating con su preferencia
interface RankedTournament {
  id: string;
  status: string;
  ratingSystem: RatingPreference['system'];
  ratingPace: RatingPreference['pace'];
  ratingStateCode: string | null;
}

interface RankOptions {
  categoriaId?: string | undefined;
  desempates?: TiebreakCriterion[] | undefined;
}

const PODIUM_SIZE = 3;

// La copia congelada al finalizar el torneo; null si no existe (torneos anteriores a la copia o sin jugadores)
async function frozenRows(tournamentId: string, categoriaId: string | undefined): Promise<StandingRow[] | null> {
  const frozen = await repo.loadFinalStandings(prisma, tournamentId);
  if (frozen.length === 0) return null;

  const categories = await repo.loadCategoryByPlayer(prisma, tournamentId);
  const rows = frozen.map((row) => ({ ...row, categoryId: categories.get(row.playerId) ?? null }));
  return categoriaId === undefined ? rows : renumberWithinCategory(rows, categoriaId);
}

// Clasificación de un torneo. Un torneo finalizado se sirve de su copia, salvo que se pida otro orden de desempates;
// el resto se deriva de los resultados
async function rank(tournament: RankedTournament, { categoriaId, desempates }: RankOptions): Promise<StandingRow[]> {
  if (tournament.status === 'FINISHED' && desempates === undefined) {
    const frozen = await frozenRows(tournament.id, categoriaId);
    if (frozen !== null) return frozen;
  }
  const input = await repo.loadStandingsInput(prisma, tournament.id);
  return computeReport('standings', { ...input, order: desempates, categoryId: categoriaId });
}

const preferenceOf = (tournament: RankedTournament): RatingPreference => ({
  system: tournament.ratingSystem,
  pace: tournament.ratingPace,
  stateCode: tournament.ratingStateCode,
});

async function entriesOf(tournament: RankedTournament, rows: readonly StandingRow[]) {
  const profiles = await repo.loadPlayerProfiles(prisma, rows.map((row) => row.playerId));
  return toStandingEntries(rows, profiles, preferenceOf(tournament), new Date());
}

async function pageOfStandings(tournament: RankedTournament, query: TournamentStandingsQuery) {
  const rows = await rank(tournament, query);
  const { skip, take } = toSkipTake(query.page, query.limit);
  return paginate(await entriesOf(tournament, rows.slice(skip, skip + take)), query.page, query.limit, rows.length);
}

// Sin torneo: los torneos del alcance con sus primeros lugares, del más reciente al más antiguo
async function globalStandings(userId: string, query: StandingsQuery) {
  const scope = await resolveScope({ userId, permission: 'report:read' });
  if (isEmptyScope(scope)) return paginate([], query.page, query.limit, 0);

  const parts: Prisma.TournamentWhereInput[] = [scopeTournamentWhere(scope)];
  if (query.desde !== undefined || query.hasta !== undefined) {
    parts.push({
      startDate: {
        ...(query.desde === undefined ? {} : { gte: query.desde }),
        ...(query.hasta === undefined ? {} : { lte: query.hasta }),
      },
    });
  }
  if (query.categoriaId !== undefined) parts.push({ categories: { some: { categoryId: query.categoriaId } } });

  const { rows, total } = await repo.listTournaments(prisma, { AND: parts }, query.page, query.limit);

  const data = [];
  for (const tournament of rows) {
    const ranked = await rank(tournament, query);
    const podium = await entriesOf(
      tournament,
      ranked.filter((row) => row.position <= PODIUM_SIZE),
    );
    data.push(toTournamentPreview(tournament, podium));
  }
  return paginate(data, query.page, query.limit, total);
}

export const reportService = {
  // Con torneo, su clasificación; sin él, el agregado de los torneos del alcance
  async standings(userId: string, query: StandingsQuery) {
    if (query.torneoId === undefined) return globalStandings(userId, query);
    const scope = await resolveScope({ userId, permission: 'report:read', tournamentId: query.torneoId });
    if (scope.kind !== 'tournament') throw new Error('El ámbito de un torneo concreto debe resolver ese torneo');
    return pageOfStandings(scope.tournament, query);
  },

  async tournamentStandings(userId: string, tournamentId: string, query: TournamentStandingsQuery) {
    const scope = await resolveScope({ userId, permission: 'report:read', tournamentId });
    if (scope.kind !== 'tournament') throw new Error('El ámbito de un torneo concreto debe resolver ese torneo');
    return pageOfStandings(scope.tournament, query);
  },

  // Orden de desempates aplicado y el valor de cada criterio por jugador
  async tournamentTiebreaks(userId: string, tournamentId: string, query: TournamentTiebreaksQuery) {
    const scope = await resolveScope({ userId, permission: 'report:read', tournamentId });
    if (scope.kind !== 'tournament') throw new Error('El ámbito de un torneo concreto debe resolver ese torneo');

    const rows = await rank(scope.tournament, query);
    const profiles = await repo.loadPlayerProfiles(prisma, rows.map((row) => row.playerId));
    return {
      order: query.desempates ?? [...DEFAULT_TIEBREAK_ORDER],
      available: [...TIEBREAK_CRITERIA],
      data: toTiebreakEntries(rows, profiles),
    };
  },
};
