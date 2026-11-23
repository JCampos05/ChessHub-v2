import type { PlayedPairing } from '../swiss/scores.js';
import type { TiebreakCriterion } from '../tiebreaks/criteria.js';
import { rankStandings } from '../tiebreaks/standings.js';
import type { ReportPlayer, StandingRow } from './types.js';

export interface StandingsReportInput {
  players: readonly ReportPlayer[];
  history: readonly PlayedPairing[];
  // Orden de desempates; sin él se usa el de la clasificación por omisión
  order?: readonly TiebreakCriterion[] | undefined;
  categoryId?: string | undefined;
}

// Filas de una categoría con la posición renumerada dentro de ella (1, 2, 2, 4): los empatados la comparten.
// Las filas deben venir ordenadas por posición general, como las entrega la clasificación
export function renumberWithinCategory(rows: readonly StandingRow[], categoryId: string): StandingRow[] {
  const inCategory = rows.filter((row) => row.categoryId === categoryId);
  let previous: { general: number; local: number } | null = null;
  return inCategory.map((row, index) => {
    const local: number = previous !== null && previous.general === row.position ? previous.local : index + 1;
    previous = { general: row.position, local };
    return { ...row, position: local };
  });
}

// Clasificación derivada de los resultados. Con categoría conserva los puntos y desempates generales
// y renumera la posición dentro de ella
export function buildStandingsReport({ players, history, order, categoryId }: StandingsReportInput): StandingRow[] {
  const categoryOf = new Map<string, string | null>();
  for (const player of players) {
    if (!categoryOf.has(player.id)) categoryOf.set(player.id, player.categoryId);
  }

  const rows: StandingRow[] = rankStandings(players, history, order).map((standing) => ({
    ...standing,
    categoryId: categoryOf.get(standing.playerId) ?? null,
  }));
  return categoryId === undefined ? rows : renumberWithinCategory(rows, categoryId);
}
