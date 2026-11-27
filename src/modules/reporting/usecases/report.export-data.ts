import {
  analyticsToReport,
  balanceToReport,
  leadersToReport,
  standingsToReport,
  type TabularReport,
} from '../../../domain/reports/tabular.js';
import { DEFAULT_TIEBREAK_ORDER, type TiebreakCriterion } from '../../../domain/tiebreaks/criteria.js';
import { prisma } from '../../../lib/prisma.js';
import { analyticsReport } from './report.analytics.js';
import { balanceReport } from './report.balance.js';
import { entriesOf, rank } from './report.ranking.js';
import { reportRepository as repo } from '../report.repository.js';
import { filteredTournamentWhere, isEmptyScope, resolveScope } from '../report.scope.js';
import type { ExportQuery } from '../report.schemas.js';

// Lugares que se muestran de cada torneo en la clasificación global
const PODIUM_SIZE = 3;

// Con torneo, su clasificación completa (sin paginar); sin él, los primeros lugares de cada torneo del alcance
async function standingsTable(userId: string, query: ExportQuery): Promise<TabularReport> {
  if (query.torneoId !== undefined) {
    const scope = await resolveScope({ userId, permission: 'report:read', tournamentId: query.torneoId });
    if (scope.kind !== 'tournament') throw new Error('El ámbito de un torneo concreto debe resolver ese torneo');

    const { tournament } = scope;
    const entries = await entriesOf(tournament, await rank(tournament, query));
    return standingsToReport({
      title: `Clasificación · ${tournament.name}`,
      criteria: query.desempates ?? [...DEFAULT_TIEBREAK_ORDER],
      rows: entries.map((entry) => ({
        position: entry.position,
        playerName: entry.player.fullName,
        clubCode: entry.player.clubCode,
        federation: entry.player.federation,
        rating: entry.player.rating,
        points: entry.points,
        tiebreaks: entry.tiebreaks as Partial<Record<TiebreakCriterion, number>>,
      })),
    });
  }

  const scope = await resolveScope({ userId, permission: 'report:read' });
  const tournaments = isEmptyScope(scope) ? [] : await repo.findTournaments(prisma, filteredTournamentWhere(scope, query));

  const summaries = [];
  for (const tournament of tournaments) {
    const ranked = await rank(tournament, query);
    const podium = await entriesOf(
      tournament,
      ranked.filter((row) => row.position <= PODIUM_SIZE),
    );
    summaries.push({
      tournamentName: tournament.name,
      status: tournament.status,
      players: ranked.length,
      leaders: podium.map((entry) => ({ position: entry.position, playerName: entry.player.fullName, points: entry.points })),
    });
  }
  return leadersToReport({ title: 'Clasificación global', tournaments: summaries });
}

async function analyticsTable(userId: string, query: ExportQuery): Promise<TabularReport> {
  const scope = await resolveScope({ userId, permission: 'report:read', tournamentId: query.torneoId });
  const data = await analyticsReport(scope, query);

  // Los agregados traen identificadores; la tabla lleva los nombres
  const tournaments = isEmptyScope(scope) ? [] : await repo.findTournaments(prisma, filteredTournamentWhere(scope, query));
  const tournamentNames = new Map(tournaments.map((tournament) => [tournament.id, tournament.name]));
  const categoryIds = new Set([...data.registrations, ...data.honor].map((row) => row.categoryId));
  const categories = await repo.loadCategoryCosts(prisma, [...categoryIds]);
  const categoryNames = new Map(categories.map((category) => [category.id, category.name]));
  const tournamentName = (id: string) => tournamentNames.get(id) ?? '';
  const categoryName = (id: string) => categoryNames.get(id) ?? '';

  const estimate = data.eloEstimate;
  return analyticsToReport({
    title: 'Analítica',
    clubs: data.clubs,
    federations: data.federations,
    ratings: data.ratings,
    results: data.results,
    rounds: data.rounds,
    duration: data.duration,
    registrations: data.registrations.map((row) => ({
      tournamentName: tournamentName(row.tournamentId),
      categoryName: categoryName(row.categoryId),
      active: row.active,
      cancelled: row.cancelled,
    })),
    performance: data.performance.map((row) => ({
      playerName: row.fullName,
      games: row.games,
      points: row.points,
      percentage: row.percentage,
    })),
    honor: data.honor.flatMap((entry) =>
      entry.podium.map((row) => ({
        tournamentName: tournamentName(entry.tournamentId),
        categoryName: categoryName(entry.categoryId),
        position: row.position,
        playerName: row.fullName,
        points: row.points,
      })),
    ),
    // Solo los jugadores con variación estimada; los sin rating no tienen cifra que mostrar
    eloChanges:
      estimate === null
        ? []
        : estimate.players.flatMap((row) =>
            row.estimatedChange === null
              ? []
              : [
                  {
                    tournamentName: tournamentName(estimate.tournamentId),
                    playerName: row.fullName,
                    change: row.estimatedChange,
                    ratedGames: row.ratedGames,
                    unratedGames: row.unratedGames,
                  },
                ],
          ),
  });
}

async function balanceTable(userId: string, query: ExportQuery): Promise<TabularReport> {
  const scope = await resolveScope({ userId, permission: 'report:balance', tournamentId: query.torneoId });
  const data = await balanceReport(scope, query);
  const tournamentNames = new Map(data.tournaments.map((row) => [row.tournamentId, row.name]));

  return balanceToReport({
    title: 'Balance de ingresos y ocupación',
    totals: data.totals,
    tournaments: data.tournaments.map((row) => ({
      tournamentName: row.name,
      capacity: row.capacity,
      active: row.active,
      cancelled: row.cancelled,
      confirmedAmount: row.confirmedAmount,
      pendingAmount: row.pendingAmount,
      totalAmount: row.totalAmount,
      occupancy: row.occupancy,
    })),
    categories: data.categories.map((row) => ({
      tournamentName: tournamentNames.get(row.tournamentId) ?? '',
      categoryName: row.categoryName,
      active: row.active,
      cancelled: row.cancelled,
      confirmedAmount: row.confirmedAmount,
      pendingAmount: row.pendingAmount,
      totalAmount: row.totalAmount,
    })),
  });
}

// El contenido de una exportación: el mismo que el reporte en pantalla, con su permiso y su ámbito, como tabla
export async function buildExportReport(userId: string, query: ExportQuery): Promise<TabularReport> {
  switch (query.reporte) {
    case 'analitica':
      return analyticsTable(userId, query);
    case 'balance':
      return balanceTable(userId, query);
    case 'clasificacion':
      return standingsTable(userId, query);
  }
}
