import { describe, expect, it } from 'vitest';
import { honorRoll, playerPerformance, type HonorTournament } from '../../../src/domain/reports/analytics.js';
import type { StandingRow } from '../../../src/domain/reports/types.js';
import type { GameOutcome, PlayedPairing } from '../../../src/domain/swiss/scores.js';

const game = (roundNumber: number, whiteId: string, blackId: string | null, result: GameOutcome): PlayedPairing => ({
  roundNumber,
  whiteId,
  blackId,
  result,
});

describe('[RF28] rendimiento por jugador', () => {
  it('cuenta partidas, puntos y porcentaje; el descanso es partida y punto completo', () => {
    // a gana a b y hace tablas con c; c descansó en la ronda 1; b y d tienen una mesa pendiente
    const history = [
      game(1, 'a', 'b', 'WHITE_WINS'),
      game(1, 'c', null, 'PENDING'),
      game(2, 'a', 'c', 'DRAW'),
      game(2, 'b', 'd', 'PENDING'),
    ];

    expect(playerPerformance(history)).toEqual([
      { playerId: 'a', games: 2, points: 1.5, percentage: 75 },
      { playerId: 'c', games: 2, points: 1.5, percentage: 75 },
      { playerId: 'b', games: 1, points: 0, percentage: 0 },
      { playerId: 'd', games: 0, points: 0, percentage: 0 },
    ]);
  });

  it('con cero partidas el porcentaje es 0 y no se divide entre cero', () => {
    const [only] = playerPerformance([game(1, 'a', 'b', 'PENDING')]);

    expect(only).toEqual({ playerId: 'a', games: 0, points: 0, percentage: 0 });
  });

  it('redondea el porcentaje a un decimal (2 de 3 → 66.7)', () => {
    const history = [game(1, 'a', 'b', 'WHITE_WINS'), game(2, 'a', 'c', 'WHITE_WINS'), game(3, 'd', 'a', 'WHITE_WINS')];

    const a = playerPerformance(history).find((row) => row.playerId === 'a');

    expect(a).toEqual({ playerId: 'a', games: 3, points: 2, percentage: 66.7 });
  });

  it('ordena por puntos, luego por porcentaje y luego por identificador', () => {
    const history = [
      game(1, 'z', 'y', 'WHITE_WINS'),
      game(1, 'x', 'w', 'DRAW'),
      game(2, 'z', 'x', 'DRAW'),
      game(2, 'y', 'w', 'WHITE_WINS'),
    ];

    expect(playerPerformance(history).map((row) => [row.playerId, row.points])).toEqual([
      ['z', 1.5],
      ['x', 1],
      ['y', 1],
      ['w', 0.5],
    ]);
  });

  it('sin historial devuelve una lista vacía y no modifica la entrada', () => {
    expect(playerPerformance([])).toEqual([]);
    expect(() => playerPerformance(Object.freeze([Object.freeze(game(1, 'a', 'b', 'DRAW'))]))).not.toThrow();
  });
});

const row = (playerId: string, position: number, categoryId: string | null, points = 0): StandingRow => ({
  playerId,
  position,
  points,
  tiebreaks: {},
  categoryId,
});

const finished = (tournamentId: string, standings: StandingRow[]): HonorTournament => ({
  tournamentId,
  status: 'FINISHED',
  standings,
});

describe('[RF28] cuadro de honor por categoría', () => {
  it('toma los tres primeros de cada categoría con la posición dentro de ella', () => {
    const roll = honorRoll([
      finished('t1', [
        row('p1', 1, 'X', 4),
        row('p2', 2, 'Y', 3.5),
        row('p3', 3, 'X', 3),
        row('p4', 4, 'X', 2),
        row('p5', 5, 'X', 1),
        row('p6', 6, 'Y', 0),
      ]),
    ]);

    expect(roll).toEqual([
      {
        tournamentId: 't1',
        categoryId: 'X',
        podium: [
          { playerId: 'p1', position: 1, points: 4 },
          { playerId: 'p3', position: 2, points: 3 },
          { playerId: 'p4', position: 3, points: 2 },
        ],
      },
      {
        tournamentId: 't1',
        categoryId: 'Y',
        podium: [
          { playerId: 'p2', position: 1, points: 3.5 },
          { playerId: 'p6', position: 2, points: 0 },
        ],
      },
    ]);
  });

  it('respeta los empates: quien comparte la posición 3 también entra (más de tres)', () => {
    const roll = honorRoll([
      finished('t1', [row('a', 1, 'X'), row('b', 2, 'X'), row('c', 3, 'X'), row('d', 3, 'X'), row('e', 5, 'X')]),
    ]);

    expect(roll[0]?.podium.map((entry) => [entry.playerId, entry.position])).toEqual([
      ['a', 1],
      ['b', 2],
      ['c', 3],
      ['d', 3],
    ]);
  });

  it('un empate en el segundo lugar deja a tres en el podio y excluye al cuarto', () => {
    const roll = honorRoll([
      finished('t1', [row('a', 1, 'X'), row('b', 2, 'X'), row('c', 2, 'X'), row('d', 4, 'X')]),
    ]);

    expect(roll[0]?.podium.map((entry) => entry.playerId)).toEqual(['a', 'b', 'c']);
  });

  it('tres empatados en el primer lugar ocupan todo el podio', () => {
    const roll = honorRoll([
      finished('t1', [row('a', 1, 'X'), row('b', 1, 'X'), row('c', 1, 'X'), row('d', 4, 'X')]),
    ]);

    expect(roll[0]?.podium.map((entry) => [entry.playerId, entry.position])).toEqual([
      ['a', 1],
      ['b', 1],
      ['c', 1],
    ]);
  });

  it('no incluye torneos que no han finalizado ni jugadores sin categoría', () => {
    const roll = honorRoll([
      { tournamentId: 't1', status: 'IN_PROGRESS', standings: [row('a', 1, 'X')] },
      { tournamentId: 't2', status: 'CANCELLED', standings: [row('b', 1, 'X')] },
      finished('t3', [row('c', 1, null), row('d', 2, 'X')]),
    ]);

    expect(roll).toEqual([
      { tournamentId: 't3', categoryId: 'X', podium: [{ playerId: 'd', position: 1, points: 0 }] },
    ]);
  });

  it('ordena por torneo y por categoría, sin depender del orden de entrada', () => {
    const roll = honorRoll([
      finished('t2', [row('a', 1, 'B'), row('b', 2, 'A')]),
      finished('t1', [row('c', 1, 'B')]),
    ]);

    expect(roll.map((entry) => [entry.tournamentId, entry.categoryId])).toEqual([
      ['t1', 'B'],
      ['t2', 'A'],
      ['t2', 'B'],
    ]);
  });

  it('sin torneos o con un torneo sin jugadores devuelve una lista vacía', () => {
    expect(honorRoll([])).toEqual([]);
    expect(honorRoll([finished('t1', [])])).toEqual([]);
  });

  it('no modifica los datos de entrada', () => {
    const tournaments: readonly HonorTournament[] = Object.freeze([
      Object.freeze({ tournamentId: 't1', status: 'FINISHED', standings: Object.freeze([Object.freeze(row('a', 1, 'X'))]) }),
    ]);

    expect(() => honorRoll(tournaments)).not.toThrow();
  });
});
