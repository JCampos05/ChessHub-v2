import type { BalanceFigures, CategoryBalance, TournamentBalance } from '../../../domain/reports/balance.js';
import { prisma } from '../../../lib/prisma.js';
import { computeReport } from '../report.compute.js';
import { reportRepository as repo } from '../report.repository.js';
import { filteredTournamentWhere, isEmptyScope, type ReportScope, type TournamentFilters } from '../report.scope.js';

export interface BalanceResponse {
  totals: BalanceFigures;
  tournaments: Array<TournamentBalance & { name: string }>;
  categories: Array<CategoryBalance & { categoryName: string }>;
}

// Ingresos (confirmados y pendientes), cancelaciones y ocupación de los torneos del alcance.
// Con una categoría, todas las cifras son las de esa categoría. Los importes salen de sumar centavos enteros
export async function balanceReport(scope: ReportScope, filters: TournamentFilters): Promise<BalanceResponse> {
  const tournaments = isEmptyScope(scope) ? [] : await repo.findTournaments(prisma, filteredTournamentWhere(scope, filters));
  const registrations = await repo.loadRegistrations(
    prisma,
    tournaments.map((tournament) => tournament.id),
    filters.categoriaId,
  );
  const categories = await repo.loadCategoryCosts(prisma, [...new Set(registrations.map((row) => row.categoryId))]);

  const report = await computeReport('balance', {
    tournaments: tournaments.map((tournament) => ({ tournamentId: tournament.id, maxPlayers: tournament.maxPlayers })),
    categories: categories.map((category) => ({ categoryId: category.id, costCents: category.costCents })),
    registrations: registrations.map(({ tournamentId, categoryId, status, paymentStatus }) => ({
      tournamentId,
      categoryId,
      status,
      paymentStatus,
    })),
  });

  const tournamentNames = new Map(tournaments.map((tournament) => [tournament.id, tournament.name]));
  const categoryNames = new Map(categories.map((category) => [category.id, category.name]));
  return {
    totals: report.totals,
    tournaments: report.tournaments.map((row) => ({ ...row, name: tournamentNames.get(row.tournamentId) ?? '' })),
    categories: report.categories.map((row) => ({ ...row, categoryName: categoryNames.get(row.categoryId) ?? '' })),
  };
}
