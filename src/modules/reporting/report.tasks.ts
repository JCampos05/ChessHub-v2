import { tournamentRatingChanges, type PlayerEloChange, type TournamentEloInput } from '../../domain/elo/tournament-elo.js';
import { buildAnalytics, type AnalyticsInput, type AnalyticsResult } from '../../domain/reports/analytics.js';
import { buildBalance, type BalanceInput, type BalanceReport } from '../../domain/reports/balance.js';
import { buildStandingsReport, type StandingsReportInput } from '../../domain/reports/standings-report.js';
import type { StandingRow } from '../../domain/reports/types.js';
import type { TaskHandlers } from '../../lib/worker-protocol.js';

// Entrada y salida de cada cálculo de reportes. Son datos simples (se copian entre hilos): ningún dato de contacto
export interface ReportTaskMap {
  standings: { input: StandingsReportInput; output: StandingRow[] };
  analytics: { input: AnalyticsInput; output: AnalyticsResult };
  balance: { input: BalanceInput; output: BalanceReport };
  elo: { input: TournamentEloInput; output: PlayerEloChange[] };
}

export type ReportTaskName = keyof ReportTaskMap;

type Runners = { [K in ReportTaskName]: (input: ReportTaskMap[K]['input']) => ReportTaskMap[K]['output'] };

// Las mismas funciones puras las ejecuta el hilo de trabajo y la ruta en línea: el resultado no depende de dónde corra
export const reportTasks: Runners = {
  standings: buildStandingsReport,
  analytics: buildAnalytics,
  balance: buildBalance,
  elo: tournamentRatingChanges,
};

type RowCounters = { [K in ReportTaskName]: (input: ReportTaskMap[K]['input']) => number };

// Filas de entrada de cada cálculo: con ellas se decide si vale la pena pagar el costo de un hilo
const rowCounters: RowCounters = {
  standings: (input) => input.players.length + input.history.length,
  analytics: (input) => input.players.length + input.games.length + input.registrations.length + input.history.length,
  balance: (input) => input.tournaments.length + input.registrations.length,
  elo: (input) => input.players.length + input.history.length,
};

export function inputRows<K extends ReportTaskName>(task: K, input: ReportTaskMap[K]['input']): number {
  return (rowCounters[task] as (value: ReportTaskMap[K]['input']) => number)(input);
}

export function runInline<K extends ReportTaskName>(task: K, input: ReportTaskMap[K]['input']): ReportTaskMap[K]['output'] {
  return (reportTasks[task] as (value: ReportTaskMap[K]['input']) => ReportTaskMap[K]['output'])(input);
}

// Tareas que atiende el hilo de trabajo: reciben el dato por mensaje, que solo viene de este mismo módulo
export const reportHandlers: TaskHandlers = {
  standings: (payload) => reportTasks.standings(payload as StandingsReportInput),
  analytics: (payload) => reportTasks.analytics(payload as AnalyticsInput),
  balance: (payload) => reportTasks.balance(payload as BalanceInput),
  elo: (payload) => reportTasks.elo(payload as TournamentEloInput),
};
