// Catálogo de eventos de dominio: tipo, agregado y contenido permitido del payload

export const EVENT_TYPES = [
  'tournament.state_changed',
  'registration.created',
  'registration.cancelled',
  'round.generated',
  'game.result_recorded',
  'tournament.updated',
  'tournament.structure_changed',
] as const;

export type EventType = (typeof EVENT_TYPES)[number];
export type AggregateType = 'tournament' | 'registration' | 'round' | 'game';

const AGGREGATE_OF: Readonly<Record<EventType, AggregateType>> = {
  'tournament.state_changed': 'tournament',
  'registration.created': 'registration',
  'registration.cancelled': 'registration',
  'round.generated': 'round',
  'game.result_recorded': 'game',
  'tournament.updated': 'tournament',
  'tournament.structure_changed': 'tournament',
};

// Campos permitidos en el payload de cada tipo: solo identificadores y datos no personales
const PAYLOAD_FIELDS: Readonly<Record<EventType, readonly string[]>> = {
  'tournament.state_changed': ['tournamentId', 'from', 'to', 'closedRoundId'],
  'registration.created': ['tournamentId', 'registrationId', 'playerId', 'categoryId', 'folio'],
  'registration.cancelled': ['tournamentId', 'registrationId', 'playerId'],
  'round.generated': ['tournamentId', 'roundId', 'roundNumber', 'pairingCount', 'closedPreviousRound', 'origin'],
  'game.result_recorded': [
    'tournamentId',
    'roundId',
    'gameId',
    'previousResult',
    'result',
    'isCorrection',
    'roundFinished',
  ],
  'tournament.updated': ['tournamentId', 'action'],
  'tournament.structure_changed': ['tournamentId', 'entityType', 'entityId', 'action'],
};

export function isEventType(value: string): value is EventType {
  return (EVENT_TYPES as readonly string[]).includes(value);
}

export function aggregateTypeOf(type: string): AggregateType {
  if (!isEventType(type)) throw new Error(`Tipo de evento desconocido: ${type}`);
  return AGGREGATE_OF[type];
}

// Construye el payload conservando solo los campos permitidos para el tipo
export function buildPayload(type: string, data: Readonly<Record<string, unknown>>): Record<string, unknown> {
  if (!isEventType(type)) throw new Error(`Tipo de evento desconocido: ${type}`);
  const payload: Record<string, unknown> = {};
  for (const field of PAYLOAD_FIELDS[type]) {
    const value = data[field];
    if (value !== undefined) payload[field] = value;
  }
  return payload;
}
