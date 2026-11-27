import { DEFAULT_TIEBREAK_ORDER, TIEBREAK_CRITERIA } from '../../domain/tiebreaks/criteria.js';
import { prisma } from '../../lib/prisma.js';
import { paginate, toSkipTake } from '../../shared/pagination.js';
import { toTiebreakEntries, toTournamentPreview } from './report.dto.js';
import { analyticsReport } from './usecases/report.analytics.js';
import { balanceReport } from './usecases/report.balance.js';
import { buildExportReport } from './usecases/report.export-data.js';
import { entriesOf, rank, type RankedTournament } from './usecases/report.ranking.js';
import { reportRepository as repo } from './report.repository.js';
import { filteredTournamentWhere, isEmptyScope, resolveScope } from './report.scope.js';
import type {
  AggregateQuery,
  ExportQuery,
  StandingsQuery,
  TournamentStandingsQuery,
  TournamentTiebreaksQuery,
} from './report.schemas.js';

const PODIUM_SIZE = 3;

async function pageOfStandings(tournament: RankedTournament, query: TournamentStandingsQuery) {
  const rows = await rank(tournament, query);
  const { skip, take } = toSkipTake(query.page, query.limit);
  return paginate(await entriesOf(tournament, rows.slice(skip, skip + take)), query.page, query.limit, rows.length);
}

// Resuelve el torneo pedido con su ámbito; el torneo existe y es del alcance del usuario
async function requireScopedTournament(userId: string, tournamentId: string) {
  const scope = await resolveScope({ userId, permission: 'report:read', tournamentId });
  if (scope.kind !== 'tournament') throw new Error('El ámbito de un torneo concreto debe resolver ese torneo');
  return scope.tournament;
}

// Sin torneo: los torneos del alcance con sus primeros lugares, del más reciente al más antiguo
async function globalStandings(userId: string, query: StandingsQuery) {
  const scope = await resolveScope({ userId, permission: 'report:read' });
  if (isEmptyScope(scope)) return paginate([], query.page, query.limit, 0);

  const { rows, total } = await repo.listTournaments(prisma, filteredTournamentWhere(scope, query), query.page, query.limit);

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
    return pageOfStandings(await requireScopedTournament(userId, query.torneoId), query);
  },

  async tournamentStandings(userId: string, tournamentId: string, query: TournamentStandingsQuery) {
    return pageOfStandings(await requireScopedTournament(userId, tournamentId), query);
  },

  // Orden de desempates aplicado y el valor de cada criterio por jugador
  async tournamentTiebreaks(userId: string, tournamentId: string, query: TournamentTiebreaksQuery) {
    const tournament = await requireScopedTournament(userId, tournamentId);
    const rows = await rank(tournament, query);
    const profiles = await repo.loadPlayerProfiles(prisma, rows.map((row) => row.playerId));
    return {
      order: query.desempates ?? [...DEFAULT_TIEBREAK_ORDER],
      available: [...TIEBREAK_CRITERIA],
      data: toTiebreakEntries(rows, profiles),
    };
  },

  async analytics(userId: string, query: AggregateQuery) {
    return analyticsReport(await resolveScope({ userId, permission: 'report:read', tournamentId: query.torneoId }), query);
  },

  async balance(userId: string, query: AggregateQuery) {
    return balanceReport(await resolveScope({ userId, permission: 'report:balance', tournamentId: query.torneoId }), query);
  },

  // El reporte elegido como tabla, para Excel y PDF; mismo permiso y ámbito que en pantalla
  async exportReport(userId: string, query: ExportQuery) {
    return buildExportReport(userId, query);
  },
};
