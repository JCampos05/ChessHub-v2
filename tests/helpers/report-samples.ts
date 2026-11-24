import type { TournamentEloInput } from '../../src/domain/elo/tournament-elo.js';
import type { AnalyticsInput } from '../../src/domain/reports/analytics.js';
import type { BalanceInput } from '../../src/domain/reports/balance.js';
import type { StandingsReportInput } from '../../src/domain/reports/standings-report.js';
import type { GameOutcome, PlayedPairing } from '../../src/domain/swiss/scores.js';
import type { ReportTaskMap, ReportTaskName } from '../../src/modules/reporting/report.tasks.js';

const pairing = (roundNumber: number, whiteId: string, blackId: string | null, result: GameOutcome): PlayedPairing => ({
  roundNumber,
  whiteId,
  blackId,
  result,
});

// Mini-torneo de seis jugadores y tres rondas calculado a mano (tabla final: p6, p1, p4, p2, p3, p5)
export const GOLDEN_HISTORY: PlayedPairing[] = [
  pairing(1, 'p1', 'p2', 'WHITE_WINS'),
  pairing(1, 'p3', 'p4', 'DRAW'),
  pairing(1, 'p5', 'p6', 'BLACK_WINS'),
  pairing(2, 'p1', 'p6', 'DRAW'),
  pairing(2, 'p2', 'p3', 'WHITE_WINS'),
  pairing(2, 'p4', 'p5', 'WHITE_WINS'),
  pairing(3, 'p1', 'p4', 'DRAW'),
  pairing(3, 'p2', 'p5', 'WHITE_WINS'),
  pairing(3, 'p3', 'p6', 'BLACK_WINS'),
];

const IDS = ['p1', 'p2', 'p3', 'p4', 'p5', 'p6'];

export const STANDINGS_SAMPLE: StandingsReportInput = {
  players: IDS.map((id, index) => ({ id, folio: index + 1, categoryId: index % 2 === 0 ? 'X' : 'Y' })),
  history: GOLDEN_HISTORY,
};

export const ANALYTICS_SAMPLE: AnalyticsInput = {
  players: IDS.map((id, index) => ({
    id,
    clubCode: index % 3 === 0 ? null : `CLUB${index % 3}`,
    federation: index === 5 ? 'USA' : 'MEX',
    rating: index === 4 ? null : 1400 + index * 130,
  })),
  games: GOLDEN_HISTORY.filter((p) => p.blackId !== null).map((p, index) => ({
    tournamentId: 't1',
    roundNumber: p.roundNumber,
    result: p.result,
    roundStartedAt: new Date('2026-11-23T10:00:00.000Z'),
    playedAt: index % 2 === 0 ? new Date(`2026-11-23T10:${10 + index}:00.000Z`) : null,
  })),
  registrations: IDS.map((id, index) => ({
    tournamentId: 't1',
    categoryId: index % 2 === 0 ? 'X' : 'Y',
    playerId: id,
    status: index === 5 ? ('CANCELLED' as const) : ('ACTIVE' as const),
  })),
  history: GOLDEN_HISTORY,
  tournaments: [
    {
      tournamentId: 't1',
      status: 'FINISHED',
      standings: ['p6', 'p1', 'p4', 'p2', 'p3', 'p5'].map((playerId, index) => ({
        playerId,
        position: index + 1,
        points: 6 - index,
        tiebreaks: {},
        categoryId: IDS.indexOf(playerId) % 2 === 0 ? 'X' : 'Y',
      })),
    },
  ],
};

export const BALANCE_SAMPLE: BalanceInput = {
  tournaments: [
    { tournamentId: 't1', maxPlayers: 8 },
    { tournamentId: 't2', maxPlayers: null },
  ],
  categories: [
    { categoryId: 'X', costCents: 3333 },
    { categoryId: 'Y', costCents: 5000 },
  ],
  registrations: IDS.map((id, index) => ({
    tournamentId: index < 4 ? 't1' : 't2',
    categoryId: index % 2 === 0 ? 'X' : 'Y',
    status: index === 3 ? ('CANCELLED' as const) : ('ACTIVE' as const),
    paymentStatus: index % 3 === 0 ? ('CONFIRMED' as const) : ('PENDING' as const),
  })),
};

export const ELO_SAMPLE: TournamentEloInput = {
  players: IDS.map((id, index) => ({ id, rating: index === 4 ? null : 1500 + index * 40, kFactor: index === 1 ? 40 : null })),
  history: GOLDEN_HISTORY,
};

// Una entrada de ejemplo para cada tarea de reportes
export const TASK_SAMPLES: { [K in ReportTaskName]: ReportTaskMap[K]['input'] } = {
  standings: STANDINGS_SAMPLE,
  analytics: ANALYTICS_SAMPLE,
  balance: BALANCE_SAMPLE,
  elo: ELO_SAMPLE,
};
