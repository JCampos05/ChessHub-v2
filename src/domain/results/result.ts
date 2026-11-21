// Reglas puras del resultado de una partida (sin Express ni Prisma)

export const RESULT_VALUES = ['WHITE_WINS', 'BLACK_WINS', 'DRAW'] as const;
export type FinalResult = (typeof RESULT_VALUES)[number];
export type StoredResult = FinalResult | 'PENDING';
export type RoundState = 'PENDING' | 'IN_PROGRESS' | 'FINISHED';

const ALIASES: Readonly<Record<string, FinalResult>> = {
  white_wins: 'WHITE_WINS',
  black_wins: 'BLACK_WINS',
  draw: 'DRAW',
  '1-0': 'WHITE_WINS',
  '0-1': 'BLACK_WINS',
  '1/2-1/2': 'DRAW',
  blancas: 'WHITE_WINS',
  negras: 'BLACK_WINS',
  tablas: 'DRAW',
  empate: 'DRAW',
};

// Convierte el texto recibido a un resultado definitivo; null si no es reconocible o es PENDING
export function normalizeResult(raw: unknown): FinalResult | null {
  if (typeof raw !== 'string') return null;
  const key = raw.trim().toLowerCase().replace(/\s+/g, '_');
  return Object.hasOwn(ALIASES, key) ? (ALIASES[key] ?? null) : null;
}

export type ResultRejection = 'ROUND_NOT_IN_PROGRESS' | 'VERSION_CONFLICT';

export type ResultDecision =
  | { kind: 'APPLY'; isCorrection: boolean }
  | { kind: 'NOOP' }
  | { kind: 'REJECT'; code: ResultRejection };

export interface DecideResultInput {
  current: StoredResult;
  incoming: FinalResult;
  // Versión vigente de la partida y la que declaró el cliente, si la declaró
  version: number;
  expectedVersion?: number | undefined;
  roundStatus: RoundState;
  // Torneo cancelado o finalizado
  tournamentFrozen: boolean;
}

// Decide qué hacer con un resultado entrante. La versión se comprueba antes que la igualdad
export function decideResult(input: DecideResultInput): ResultDecision {
  if (input.tournamentFrozen || input.roundStatus !== 'IN_PROGRESS') {
    return { kind: 'REJECT', code: 'ROUND_NOT_IN_PROGRESS' };
  }
  if (input.expectedVersion !== undefined && input.expectedVersion !== input.version) {
    return { kind: 'REJECT', code: 'VERSION_CONFLICT' };
  }
  if (input.current === input.incoming) return { kind: 'NOOP' };
  return { kind: 'APPLY', isCorrection: input.current !== 'PENDING' };
}

// Una ronda termina cuando tiene mesas con negras y ninguna sin resultado
export function isRoundComplete(input: { pairingsWithBlack: number; pendingGames: number }): boolean {
  return input.pairingsWithBlack > 0 && input.pendingGames === 0;
}
