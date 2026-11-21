import { describe, expect, it } from 'vitest';
import { aggregateTypeOf, buildPayload, EVENT_TYPES, isEventType } from '../../../src/domain/events/catalog.js';

describe('catálogo de eventos (RF24, P-56)', () => {
  it.each([
    ['tournament.state_changed', 'tournament'],
    ['registration.created', 'registration'],
    ['registration.cancelled', 'registration'],
    ['round.generated', 'round'],
    ['game.result_recorded', 'game'],
    ['tournament.updated', 'tournament'],
    ['tournament.structure_changed', 'tournament'],
  ])('[RF24] %s pertenece al agregado %s', (type, aggregate) => {
    expect(aggregateTypeOf(type)).toBe(aggregate);
  });

  it('[RF24] el catálogo tiene los siete tipos y los reconoce', () => {
    expect(EVENT_TYPES).toHaveLength(7);
    expect(EVENT_TYPES.every((type) => isEventType(type))).toBe(true);
    expect(isEventType('otro.evento')).toBe(false);
  });

  it('[RF24] un tipo desconocido lanza error', () => {
    expect(() => aggregateTypeOf('otro.evento')).toThrow(/desconocido/);
    expect(() => buildPayload('otro.evento', {})).toThrow(/desconocido/);
  });

  it('[RF24] el payload conserva solo los campos permitidos del tipo', () => {
    const payload = buildPayload('game.result_recorded', {
      tournamentId: 't1',
      gameId: 'g1',
      result: 'DRAW',
      isCorrection: false,
      phone: '6671234567',
      email: 'persona@correo.mx',
      birthDate: '2012-03-04',
    });

    expect(payload).toEqual({ tournamentId: 't1', gameId: 'g1', result: 'DRAW', isCorrection: false });
  });

  it('[RF24] omite los campos no enviados y conserva los nulos y falsos', () => {
    expect(buildPayload('tournament.state_changed', { tournamentId: 't1', from: 'A', to: 'B', closedRoundId: null })).toEqual({
      tournamentId: 't1',
      from: 'A',
      to: 'B',
      closedRoundId: null,
    });
    expect(buildPayload('tournament.updated', { tournamentId: 't1' })).toEqual({ tournamentId: 't1' });
  });

  it('[RF24] ningún tipo admite datos de contacto en su payload', () => {
    const contact = { phone: '1', email: 'a@b.c', birthDate: 'x', fullName: 'Nombre' };
    for (const type of EVENT_TYPES) expect(buildPayload(type, contact)).toEqual({});
  });
});
