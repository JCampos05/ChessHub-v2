import { z } from 'zod';
import { listEnvelope } from './common.js';

// Formas de las respuestas 2xx. Son looseObject con los campos principales de cada DTO: documentan el contrato
// sin impedir que el servicio agregue campos nuevos, y la prueba de contrato las valida contra respuestas reales.

const id = z.uuid().describe('Identificador (UUID)');
const timestamp = z.iso.datetime().describe('Fecha y hora en UTC (ISO 8601)');
const calendarDate = z.iso.date().describe('Fecha sin hora (AAAA-MM-DD)');

const nullable = <T extends z.ZodType>(schema: T) => schema.nullable();

// --- Autenticación y usuarios ---

export const userShape = z.looseObject({
  id,
  email: z.string(),
  fullName: nullable(z.string()),
  isActive: z.boolean(),
  createdAt: timestamp,
  roles: z.array(
    z.looseObject({
      role: z.string().describe('Código del rol'),
      scopeType: z.string().describe('Ámbito del rol (por ejemplo FEDERATION o TOURNAMENT)'),
      scopeId: nullable(z.string()),
    }),
  ),
});

export const tokensShape = z.looseObject({
  token: z.string().describe('Igual que `accessToken`'),
  accessToken: z.string(),
  refreshToken: z.string(),
  tokenType: z.literal('Bearer'),
  expiresIn: z.number().int().describe('Segundos de vigencia del token de acceso'),
});

export const loginShape = tokensShape.extend({ user: userShape });

export const messageShape = z.looseObject({ message: z.string() });

// --- Salud ---

const redisState = z.enum(['up', 'down', 'disabled']);

export const healthShape = z.looseObject({
  status: z.enum(['ok', 'error']),
  timestamp,
  uptime: z.number().int().describe('Segundos desde que arrancó el proceso'),
  database: z.enum(['up', 'down']),
  redis: redisState,
});

export const rootShape = z.looseObject({ name: z.string(), status: z.literal('ok'), health: z.string() });

// --- Catálogos y jugadores ---

// Los campos privados solo se devuelven a quien tiene permiso sobre el jugador
export const playerShape = z.looseObject({
  id,
  fullName: z.string(),
  birthYear: nullable(z.number().int()),
  sex: nullable(z.string()),
  federation: z.string(),
  fideId: nullable(z.string()),
  clubCode: nullable(z.string()),
  ratingElo: nullable(z.number()),
  status: z.enum(['PENDING', 'ACTIVE', 'INACTIVE']),
  birthDate: nullable(calendarDate).optional(),
  nationalId: nullable(z.string()).optional(),
  email: nullable(z.string()).optional(),
  phone: nullable(z.string()).optional(),
  kFactor: nullable(z.number()).optional(),
  createdAt: timestamp.optional(),
});

export const ratingShape = z.looseObject({
  id,
  playerId: id,
  system: z.enum(['FIDE', 'NATIONAL', 'STATE']),
  pace: z.enum(['STANDARD', 'RAPID', 'BLITZ']),
  stateCode: nullable(z.string()),
  value: z.number(),
  validFrom: calendarDate,
  createdAt: timestamp,
});

export const categoryShape = z.looseObject({
  id,
  name: z.string(),
  description: nullable(z.string()),
  minAge: nullable(z.number().int()),
  maxAge: nullable(z.number().int()),
  defaultCost: z.number(),
  usesElo: z.boolean(),
  isActive: z.boolean(),
  createdAt: timestamp,
  updatedAt: timestamp,
});

// --- Torneos y su estructura ---

export const tournamentShape = z.looseObject({
  id,
  name: z.string(),
  description: nullable(z.string()),
  venue: nullable(z.string()),
  city: nullable(z.string()),
  startDate: calendarDate,
  endDate: calendarDate,
  roundsPlanned: nullable(z.number().int()),
  maxPlayers: nullable(z.number().int()),
  registeredCount: z.number().int().describe('Inscripciones activas; el cupo restante es `maxPlayers - registeredCount`'),
  timeControl: nullable(z.string()),
  ratingSystem: z.enum(['FIDE', 'NATIONAL', 'STATE']),
  ratingPace: z.enum(['STANDARD', 'RAPID', 'BLITZ']),
  ratingStateCode: nullable(z.string()),
  status: z.string().describe('REGISTRATION_OPEN, REGISTRATION_CLOSED, IN_PROGRESS, ROUND_IN_PROGRESS, FINISHED o CANCELLED'),
  isActive: z.boolean(),
  createdAt: timestamp,
  updatedAt: timestamp,
});

export const stateChangeShape = z.looseObject({
  id,
  entityType: z.string(),
  entityId: id,
  from: z.string(),
  to: z.string(),
  changedById: nullable(id),
  reason: nullable(z.string()),
  createdAt: timestamp,
});

export const registrationShape = z.looseObject({
  id,
  tournamentId: id,
  categoryId: id,
  playerId: id,
  folio: z.number().int(),
  status: z.enum(['ACTIVE', 'CANCELLED']),
  paymentStatus: z.enum(['PENDING', 'CONFIRMED']),
  paymentConfirmedAt: nullable(timestamp),
  cancelledAt: nullable(timestamp),
  createdAt: timestamp,
  updatedAt: timestamp,
  player: z.looseObject({ id, fullName: z.string() }).describe('Solo identificador y nombre; nunca contacto'),
});

export const roundShape = z.looseObject({
  id,
  tournamentId: id,
  number: z.number().int(),
  status: z.enum(['PENDING', 'IN_PROGRESS', 'FINISHED']),
  startedAt: nullable(timestamp),
  finishedAt: nullable(timestamp),
  isActive: z.boolean(),
  createdAt: timestamp,
  updatedAt: timestamp,
});

export const pairingShape = z.looseObject({
  id,
  tournamentId: id,
  roundNumber: z.number().int(),
  board: z.number().int(),
  whitePlayerId: id,
  blackPlayerId: nullable(id),
  isBye: z.boolean().describe('Verdadero cuando no hay jugador de negras (descanso)'),
  origin: z.enum(['MANUAL', 'AUTO']),
  isActive: z.boolean(),
  createdAt: timestamp,
  updatedAt: timestamp,
});

export const generatedRoundShape = roundShape.extend({ pairings: z.array(pairingShape) });

export const summaryShape = z.looseObject({
  tournamentId: id,
  registrations: z.number().int(),
  roundsGenerated: z.number().int(),
  roundsFinished: z.number().int(),
  gamesPlayed: z.number().int(),
  gamesPending: z.number().int(),
  lastEventAt: nullable(timestamp),
  updatedAt: timestamp,
});

// --- Partidas ---

export const gameShape = z.looseObject({
  id,
  tournamentId: id,
  roundNumber: z.number().int(),
  pairingId: nullable(id),
  whitePlayerId: id,
  blackPlayerId: id,
  result: z.enum(['PENDING', 'WHITE_WINS', 'BLACK_WINS', 'DRAW']),
  version: z.number().int().describe('Se incrementa con cada resultado; sirve para detectar cambios concurrentes'),
  pgn: nullable(z.string()),
  playedAt: nullable(timestamp),
  isActive: z.boolean(),
  createdAt: timestamp,
  updatedAt: timestamp,
});

export const resultChangeShape = z.looseObject({
  id,
  gameId: id,
  previousResult: z.string(),
  newResult: z.string(),
  changedById: nullable(id),
  reason: nullable(z.string()),
  isCorrection: z.boolean(),
  createdAt: timestamp,
});

// --- Notificaciones, bitácora y eventos ---

export const notificationShape = z.looseObject({
  id,
  type: z.string(),
  title: z.string(),
  body: z.string(),
  data: z.unknown(),
  readAt: nullable(timestamp),
  createdAt: timestamp,
});

export const countShape = z.looseObject({ count: z.number().int() });
export const updatedShape = z.looseObject({ updated: z.number().int() });

export const auditLogShape = z.looseObject({
  id,
  actorId: nullable(id),
  action: z.string(),
  entityType: z.string(),
  entityId: z.string(),
  before: z.unknown(),
  after: z.unknown(),
  requestId: nullable(z.string()),
  ipAddress: nullable(z.string()),
  createdAt: timestamp,
});

export const eventShape = z.looseObject({
  id,
  type: z.string(),
  aggregateType: z.string(),
  aggregateId: z.string(),
  payload: z.unknown(),
  actorId: nullable(id),
  occurredAt: timestamp,
  processedAt: nullable(timestamp),
  attempts: z.number().int(),
});

// --- Reportes ---

const standingPlayer = z.looseObject({
  id,
  fullName: z.string(),
  clubCode: nullable(z.string()),
  federation: z.string(),
  rating: nullable(z.number()),
});

export const standingEntryShape = z.looseObject({
  position: z.number().int(),
  points: z.number(),
  tiebreaks: z.record(z.string(), z.number()),
  categoryId: nullable(id),
  player: standingPlayer,
});

export const tournamentPreviewShape = z.looseObject({
  tournament: z.looseObject({
    id,
    name: z.string(),
    city: nullable(z.string()),
    startDate: calendarDate,
    endDate: calendarDate,
    status: z.string(),
  }),
  podium: z.array(standingEntryShape),
});

export const tiebreaksShape = z.looseObject({
  order: z.array(z.string()).describe('Criterios aplicados, en orden'),
  available: z.array(z.string()).describe('Criterios disponibles'),
  data: z.array(
    z.looseObject({
      position: z.number().int(),
      playerId: id,
      fullName: z.string(),
      points: z.number(),
      tiebreaks: z.record(z.string(), z.number()),
    }),
  ),
});

export const analyticsShape = z.looseObject({
  tournaments: z.number().int(),
  players: z.number().int(),
  performance: z.array(z.looseObject({ playerId: id, fullName: z.string() })),
  honor: z.array(
    z.looseObject({
      tournamentId: id,
      categoryId: nullable(id),
      podium: z.array(
        z.looseObject({ playerId: id, fullName: z.string(), position: z.number().int(), points: z.number() }),
      ),
    }),
  ),
  eloEstimate: nullable(z.looseObject({ tournamentId: id, estimated: z.literal(true) })).describe(
    'Solo cuando se pide un torneo concreto; es una estimación y no se guarda',
  ),
});

export const balanceShape = z.looseObject({
  totals: z.looseObject({}),
  tournaments: z.array(z.looseObject({ tournamentId: id, name: z.string() })),
  categories: z.array(z.looseObject({ categoryId: id, categoryName: z.string() })),
});

// --- Listas ---

export const lists = {
  players: listEnvelope(playerShape),
  ratings: listEnvelope(ratingShape),
  categories: listEnvelope(categoryShape),
  tournaments: listEnvelope(tournamentShape),
  stateChanges: listEnvelope(stateChangeShape),
  registrations: listEnvelope(registrationShape),
  rounds: listEnvelope(roundShape),
  pairings: listEnvelope(pairingShape),
  games: listEnvelope(gameShape),
  resultChanges: listEnvelope(resultChangeShape),
  notifications: listEnvelope(notificationShape),
  auditLogs: listEnvelope(auditLogShape),
  events: listEnvelope(eventShape),
  standings: listEnvelope(standingEntryShape),
  tournamentPreviews: listEnvelope(tournamentPreviewShape),
} as const;

// Respuesta de las clasificaciones: con torneo, posiciones; sin torneo, torneos con su podio
export const standingsShape = z.union([lists.standings, lists.tournamentPreviews]);

export const dataOnlyShape = <T extends z.ZodType>(item: T) => z.looseObject({ data: z.array(item) });
