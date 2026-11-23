// Los reportes como tablas: una misma estructura para Excel, PDF y sus pruebas
// Solo se exponen datos públicos del jugador (nombre, club, federación y rating); nunca contacto 
import type { TiebreakCriterion } from '../tiebreaks/criteria.js';
import type { RatingBucket, ResultsSplit } from './analytics.js';
import type { BalanceFigures } from './balance.js';

export type Cell = string | number | null;

export interface ReportSheet {
  name: string;
  headers: string[];
  rows: Cell[][];
}

export interface TabularReport {
  title: string;
  sheets: ReportSheet[];
}

const CRITERION_LABELS: Record<TiebreakCriterion, string> = {
  BUCHHOLZ: 'Buchholz',
  BUCHHOLZ_CUT1: 'Buchholz corte 1',
  BUCHHOLZ_MEDIAN1: 'Buchholz mediano 1',
  SONNEBORN_BERGER: 'Sonneborn-Berger',
  WINS: 'Victorias',
  BLACK_WINS: 'Victorias con negras',
  DIRECT_ENCOUNTER: 'Enfrentamiento directo',
  PROGRESSIVE: 'Progresivo',
};

// --- Clasificación de un torneo ---

export interface StandingsExport {
  title: string;
  criteria: readonly TiebreakCriterion[];
  rows: ReadonlyArray<{
    position: number;
    playerName: string;
    clubCode: string | null;
    federation: string;
    rating: number | null;
    points: number;
    tiebreaks: Partial<Record<TiebreakCriterion, number>>;
  }>;
}

export function standingsToReport(data: StandingsExport): TabularReport {
  return {
    title: data.title,
    sheets: [
      {
        name: 'Clasificación',
        headers: ['Pos.', 'Jugador', 'Club', 'Federación', 'Rating', 'Puntos', ...data.criteria.map((c) => CRITERION_LABELS[c])],
        rows: data.rows.map((row) => [
          row.position,
          row.playerName,
          row.clubCode,
          row.federation,
          row.rating,
          row.points,
          ...data.criteria.map((criterion) => row.tiebreaks[criterion] ?? null),
        ]),
      },
    ],
  };
}

// --- Clasificación global: los primeros lugares de cada torneo ---

export interface LeadersExport {
  title: string;
  tournaments: ReadonlyArray<{
    tournamentName: string;
    status: string;
    players: number;
    leaders: ReadonlyArray<{ position: number; playerName: string; points: number }>;
  }>;
}

export function leadersToReport(data: LeadersExport): TabularReport {
  const rows: Cell[][] = data.tournaments.flatMap((tournament) =>
    tournament.leaders.length === 0
      ? [[tournament.tournamentName, tournament.status, tournament.players, null, null, null]]
      : tournament.leaders.map((leader) => [
          tournament.tournamentName,
          tournament.status,
          tournament.players,
          leader.position,
          leader.playerName,
          leader.points,
        ]),
  );
  return {
    title: data.title,
    sheets: [{ name: 'Clasificación global', headers: ['Torneo', 'Estado', 'Jugadores', 'Pos.', 'Jugador', 'Puntos'], rows }],
  };
}

// --- Analítica ---

export interface AnalyticsExport {
  title: string;
  clubs: ReadonlyArray<{ club: string | null; count: number }>;
  federations: ReadonlyArray<{ federation: string; count: number }>;
  ratings: { buckets: readonly RatingBucket[]; unrated: number };
  results: ResultsSplit;
  rounds: ReadonlyArray<{ roundNumber: number; games: number; played: number }>;
  duration: { averageMinutes: number | null; games: number };
  registrations: ReadonlyArray<{ tournamentName: string; categoryName: string; active: number; cancelled: number }>;
  performance: ReadonlyArray<{ playerName: string; games: number; points: number; percentage: number }>;
  honor: ReadonlyArray<{ tournamentName: string; categoryName: string; position: number; playerName: string; points: number }>;
  eloChanges: ReadonlyArray<{ tournamentName: string; playerName: string; change: number; ratedGames: number; unratedGames: number }>;
}

export function analyticsToReport(data: AnalyticsExport): TabularReport {
  const ratingRows: Cell[][] = data.ratings.buckets.map((bucket) => [`${bucket.from}-${bucket.to}`, bucket.count]);
  if (data.ratings.unrated > 0) ratingRows.push(['Sin rating', data.ratings.unrated]);

  return {
    title: data.title,
    sheets: [
      {
        name: 'Resumen',
        headers: ['Indicador', 'Valor'],
        rows: [
          ['Victorias de blancas', data.results.whiteWins],
          ['Victorias de negras', data.results.blackWins],
          ['Tablas', data.results.draws],
          ['Partidas pendientes', data.results.pending],
          ['Partidas con resultado', data.results.played],
          ['Duración media (minutos)', data.duration.averageMinutes],
          ['Partidas con duración conocida', data.duration.games],
        ],
      },
      { name: 'Clubes', headers: ['Club', 'Jugadores'], rows: data.clubs.map((row) => [row.club ?? 'Sin club', row.count]) },
      { name: 'Federaciones', headers: ['Federación', 'Jugadores'], rows: data.federations.map((row) => [row.federation, row.count]) },
      { name: 'Rating', headers: ['Rango', 'Jugadores'], rows: ratingRows },
      {
        name: 'Partidas por ronda',
        headers: ['Ronda', 'Partidas', 'Con resultado'],
        rows: data.rounds.map((row) => [row.roundNumber, row.games, row.played]),
      },
      {
        name: 'Inscripciones',
        headers: ['Torneo', 'Categoría', 'Activas', 'Canceladas'],
        rows: data.registrations.map((row) => [row.tournamentName, row.categoryName, row.active, row.cancelled]),
      },
      {
        name: 'Rendimiento',
        headers: ['Jugador', 'Partidas', 'Puntos', 'Porcentaje'],
        rows: data.performance.map((row) => [row.playerName, row.games, row.points, row.percentage]),
      },
      {
        name: 'Cuadro de honor',
        headers: ['Torneo', 'Categoría', 'Pos.', 'Jugador', 'Puntos'],
        rows: data.honor.map((row) => [row.tournamentName, row.categoryName, row.position, row.playerName, row.points]),
      },
      {
        name: 'Variación de Elo (estimada)',
        headers: ['Torneo', 'Jugador', 'Variación estimada', 'Partidas valoradas', 'Partidas sin valorar'],
        rows: data.eloChanges.map((row) => [row.tournamentName, row.playerName, row.change, row.ratedGames, row.unratedGames]),
      },
    ],
  };
}

// --- Balance ---

export interface BalanceExport {
  title: string;
  tournaments: ReadonlyArray<{
    tournamentName: string;
    capacity: number | null;
    active: number;
    cancelled: number;
    confirmedAmount: number;
    pendingAmount: number;
    totalAmount: number;
    occupancy: number | null;
  }>;
  categories: ReadonlyArray<{
    tournamentName: string;
    categoryName: string;
    active: number;
    cancelled: number;
    confirmedAmount: number;
    pendingAmount: number;
    totalAmount: number;
  }>;
  totals: BalanceFigures;
}

export function balanceToReport(data: BalanceExport): TabularReport {
  return {
    title: data.title,
    sheets: [
      {
        name: 'Torneos',
        headers: ['Torneo', 'Cupo', 'Activas', 'Canceladas', 'Ingresos confirmados', 'Ingresos pendientes', 'Total', 'Ocupación (%)'],
        rows: data.tournaments.map((row) => [
          row.tournamentName,
          row.capacity,
          row.active,
          row.cancelled,
          row.confirmedAmount,
          row.pendingAmount,
          row.totalAmount,
          row.occupancy,
        ]),
      },
      {
        name: 'Categorías',
        headers: ['Torneo', 'Categoría', 'Activas', 'Canceladas', 'Ingresos confirmados', 'Ingresos pendientes', 'Total'],
        rows: data.categories.map((row) => [
          row.tournamentName,
          row.categoryName,
          row.active,
          row.cancelled,
          row.confirmedAmount,
          row.pendingAmount,
          row.totalAmount,
        ]),
      },
      {
        name: 'Totales',
        headers: ['Activas', 'Canceladas', 'Confirmadas', 'Pendientes', 'Ingresos confirmados', 'Ingresos pendientes', 'Total'],
        rows: [
          [
            data.totals.active,
            data.totals.cancelled,
            data.totals.confirmedCount,
            data.totals.pendingCount,
            data.totals.confirmedAmount,
            data.totals.pendingAmount,
            data.totals.totalAmount,
          ],
        ],
      },
    ],
  };
}

// --- Texto para el PDF ---

const asText = (cell: Cell): string => (cell === null ? '' : String(cell));

// Título y, por cada hoja, una línea en blanco, su nombre, los encabezados y las filas separados por barras
export function pdfLines(report: TabularReport): string[] {
  const lines = [report.title];
  for (const sheet of report.sheets) {
    lines.push('', sheet.name, sheet.headers.join(' | '));
    for (const row of sheet.rows) lines.push(row.map(asText).join(' | '));
  }
  return lines;
}
