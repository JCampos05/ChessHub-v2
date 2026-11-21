// Instantáneas para la bitácora: lista blanca por entidad. Nunca pasan teléfono, correo,
// fecha de nacimiento, contraseñas ni tokens aunque la fila recibida los traiga

type Row = object;
type Scalar = string | number | boolean | null;
export type Snapshot = Record<string, Scalar>;

const TOURNAMENT_FIELDS = [
  'id',
  'name',
  'description',
  'venue',
  'city',
  'startDate',
  'endDate',
  'roundsPlanned',
  'maxPlayers',
  'timeControl',
  'ratingSystem',
  'ratingPace',
  'ratingStateCode',
  'status',
  'registeredCount',
  'isActive',
  'createdById',
] as const;

const REGISTRATION_FIELDS = [
  'id',
  'tournamentId',
  'categoryId',
  'playerId',
  'folio',
  'status',
  'paymentStatus',
  'paymentConfirmedById',
  'paymentConfirmedAt',
  'cancelledById',
  'cancelledAt',
] as const;

const ROUND_FIELDS = ['id', 'tournamentId', 'number', 'status', 'startedAt', 'finishedAt', 'isActive'] as const;

const PAIRING_FIELDS = [
  'id',
  'tournamentId',
  'roundNumber',
  'board',
  'whitePlayerId',
  'blackPlayerId',
  'origin',
  'isActive',
] as const;

const GAME_FIELDS = [
  'id',
  'tournamentId',
  'roundNumber',
  'pairingId',
  'whitePlayerId',
  'blackPlayerId',
  'result',
  'version',
  'playedAt',
  'isActive',
] as const;

function toScalar(value: unknown): Scalar {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value;
  return null;
}

function pick(row: Row, fields: readonly string[]): Snapshot {
  const source = row as Record<string, unknown>;
  return Object.fromEntries(fields.map((field) => [field, toScalar(source[field])]));
}

export const tournamentSnapshot = (row: Row): Snapshot => pick(row, TOURNAMENT_FIELDS);
export const registrationSnapshot = (row: Row): Snapshot => pick(row, REGISTRATION_FIELDS);
export const roundSnapshot = (row: Row): Snapshot => pick(row, ROUND_FIELDS);
export const pairingSnapshot = (row: Row): Snapshot => pick(row, PAIRING_FIELDS);

// El PGN puede ser largo y no aporta a la bitácora: solo se anota si existe
export const gameSnapshot = (row: Row): Snapshot => ({
  ...pick(row, GAME_FIELDS),
  hasPgn: typeof (row as { pgn?: unknown }).pgn === 'string' && (row as { pgn: string }).pgn.length > 0,
});

// Categorías vinculadas a un torneo, en orden estable
export const categoryLinkSnapshot = (tournamentId: string, categoryIds: readonly string[]) => ({
  tournamentId,
  categoryIds: [...categoryIds].sort(),
});
