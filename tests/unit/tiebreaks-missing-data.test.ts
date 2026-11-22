import { describe, expect, it } from 'vitest';
import { type PlayedPairing } from '../../src/domain/swiss/scores.js';
import { rankStandings } from '../../src/domain/tiebreaks/standings.js';
import { buchholzCriterion, sonnebornBergerCriterion } from '../../src/domain/tiebreaks/type-tiebreaks.js';
import type { PlayerStats } from '../../src/domain/tiebreaks/types.js';

const stats = (opponentId: string): PlayerStats => ({
  games: [{ opponentId, points: 1, color: 'W' }],
  progressive: 1,
});

describe('desempates con datos incompletos (P-41, C-41)', () => {
  it('un rival sin puntaje registrado cuenta como 0 en Buchholz y en Sonneborn-Berger', () => {
    const scores = new Map<string, number>();

    expect(buchholzCriterion(stats('desconocido'), scores)).toBe(0);
    expect(sonnebornBergerCriterion(stats('desconocido'), scores)).toBe(0);
  });

  it('un rival con puntaje se suma tal cual', () => {
    const scores = new Map([['rival', 2.5]]);

    expect(buchholzCriterion(stats('rival'), scores)).toBe(2.5);
    expect(sonnebornBergerCriterion(stats('rival'), scores)).toBe(2.5);
  });
});

describe('clasificación: orden y posiciones (C-41)', () => {
  const draw = (white: string, black: string, round = 1): PlayedPairing => ({
    roundNumber: round,
    whiteId: white,
    blackId: black,
    result: 'DRAW',
  });

  it('sin partidas, todos empatan en la posición 1 y salen por folio', () => {
    const standings = rankStandings(
      [
        { id: 'c', folio: 3 },
        { id: 'a', folio: 1 },
        { id: 'b', folio: 2 },
      ],
      [],
    );

    expect(standings.map((s) => [s.playerId, s.position, s.points])).toEqual([
      ['a', 1, 0],
      ['b', 1, 0],
      ['c', 1, 0],
    ]);
    // Cada criterio se evaluó y no separó a nadie: todos quedan con valor 0
    expect(standings.every((s) => s.tiebreaks.BUCHHOLZ === 0 && s.tiebreaks.WINS === 0)).toBe(true);
  });

  it('con el mismo folio el orden lo da el identificador y un jugador repetido cuenta una vez', () => {
    const standings = rankStandings(
      [
        { id: 'b', folio: 1 },
        { id: 'a', folio: 1 },
        { id: 'b', folio: 9 },
      ],
      [],
    );

    expect(standings.map((s) => s.playerId)).toEqual(['a', 'b']);
  });

  it('un jugador sin partidas queda con 0 puntos detrás de quien sí jugó, y los empatados comparten posición', () => {
    const standings = rankStandings(
      [
        { id: 'a', folio: 1 },
        { id: 'b', folio: 2 },
        { id: 'c', folio: 3 },
      ],
      [draw('a', 'b')],
    );

    expect(standings.map((s) => [s.playerId, s.position, s.points])).toEqual([
      ['a', 1, 0.5],
      ['b', 1, 0.5],
      ['c', 3, 0],
    ]);
  });
});
