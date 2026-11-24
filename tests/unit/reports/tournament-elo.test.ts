import { describe, expect, it } from 'vitest';
import { tournamentRatingChanges } from '../../../src/domain/elo/tournament-elo.js';
import type { GameOutcome, PlayedPairing } from '../../../src/domain/swiss/scores.js';

const game = (roundNumber: number, whiteId: string, blackId: string | null, result: GameOutcome): PlayedPairing => ({
  roundNumber,
  whiteId,
  blackId,
  result,
});

const player = (id: string, rating: number | null, kFactor: number | null = null) => ({ id, rating, kFactor });

describe('[RF28] variación de Elo estimada por torneo', () => {
  it('una victoria entre iguales suma 10 al ganador y resta 10 al perdedor con K = 20', () => {
    const rows = tournamentRatingChanges({
      players: [player('a', 1500, 20), player('b', 1500, 20)],
      history: [game(1, 'a', 'b', 'WHITE_WINS')],
    });

    expect(rows).toEqual([
      { playerId: 'a', rating: 1500, kFactor: 20, change: 10, ratedGames: 1, unratedGames: 0 },
      { playerId: 'b', rating: 1500, kFactor: 20, change: -10, ratedGames: 1, unratedGames: 0 },
    ]);
  });

  it('cada jugador usa su propio factor K y el sin factor usa 20', () => {
    const rows = tournamentRatingChanges({
      players: [player('a', 1500, 40), player('b', 1500, null)],
      history: [game(1, 'a', 'b', 'DRAW'), game(2, 'b', 'a', 'BLACK_WINS')],
    });

    // a: tablas (0) y victoria (+0.5 x K = 20) · b: tablas (0) y derrota (−0.5 x 20 = −10)
    const byPlayer = new Map(rows.map((row) => [row.playerId, row]));
    expect(byPlayer.get('a')).toMatchObject({ kFactor: 40, change: 20 });
    expect(byPlayer.get('b')).toMatchObject({ kFactor: 20, change: -10 });
  });

  it('suma varias partidas contra rivales de distinto rating', () => {
    const rows = tournamentRatingChanges({
      players: [player('a', 1500, 20), player('b', 1500, 20), player('c', 1700, 20)],
      history: [game(1, 'a', 'b', 'WHITE_WINS'), game(2, 'a', 'c', 'DRAW')],
    });

    // a: 20 x (1 − 0.5) + 20 x (0.5 - 0.24025) = 10 + 5.195 = 15.195 -> 15.2
    expect(rows.find((row) => row.playerId === 'a')).toMatchObject({ change: 15.2, ratedGames: 2, unratedGames: 0 });
  });

  it('las mesas sin resultado no cuentan para nadie', () => {
    const rows = tournamentRatingChanges({
      players: [player('a', 1500, 20), player('b', 1500, 20)],
      history: [game(1, 'a', 'b', 'PENDING')],
    });

    expect(rows.map((row) => [row.playerId, row.change, row.ratedGames, row.unratedGames])).toEqual([
      ['a', 0, 0, 0],
      ['b', 0, 0, 0],
    ]);
  });

  it('un descanso no mueve el rating y se informa como partida sin valorar', () => {
    const rows = tournamentRatingChanges({
      players: [player('a', 1400, 20)],
      history: [game(1, 'a', null, 'PENDING')],
    });

    expect(rows).toEqual([{ playerId: 'a', rating: 1400, kFactor: 20, change: 0, ratedGames: 0, unratedGames: 1 }]);
  });

  it('un rival sin rating no cuenta para quien sí lo tiene y se informa', () => {
    const rows = tournamentRatingChanges({
      players: [player('a', 1500, 20), player('x', null)],
      history: [game(1, 'a', 'x', 'WHITE_WINS')],
    });

    expect(rows.find((row) => row.playerId === 'a')).toMatchObject({ change: 0, ratedGames: 0, unratedGames: 1 });
  });

  it('un jugador sin rating vigente no tiene variación (null) y se cuentan sus partidas como sin valorar', () => {
    const rows = tournamentRatingChanges({
      players: [player('a', 1500, 20), player('x', null)],
      history: [game(1, 'a', 'x', 'WHITE_WINS'), game(2, 'x', 'a', 'DRAW')],
    });

    expect(rows.find((row) => row.playerId === 'x')).toEqual({
      playerId: 'x',
      rating: null,
      kFactor: 20,
      change: null,
      ratedGames: 0,
      unratedGames: 2,
    });
  });

  it('un jugador que aparece en el historial pero no en la lista se trata como sin rating', () => {
    const rows = tournamentRatingChanges({
      players: [player('a', 1500, 20)],
      history: [game(1, 'a', 'fantasma', 'WHITE_WINS')],
    });

    expect(rows.map((row) => row.playerId)).toEqual(['a']);
    expect(rows[0]).toMatchObject({ change: 0, ratedGames: 0, unratedGames: 1 });
  });

  it('ordena por variación de mayor a menor, con los sin rating al final y a igualdad por identificador', () => {
    const rows = tournamentRatingChanges({
      players: [player('z', 1500, 20), player('y', 1500, 20), player('x', null), player('w', 1500, 20)],
      history: [game(1, 'z', 'y', 'WHITE_WINS'), game(1, 'w', 'x', 'DRAW')],
    });

    expect(rows.map((row) => [row.playerId, row.change])).toEqual([
      ['z', 10],
      ['w', 0],
      ['y', -10],
      ['x', null],
    ]);
  });

  it('sin jugadores devuelve una lista vacía y no modifica la entrada', () => {
    expect(tournamentRatingChanges({ players: [], history: [] })).toEqual([]);
    expect(() =>
      tournamentRatingChanges({
        players: Object.freeze([Object.freeze(player('a', 1500, 20))]),
        history: Object.freeze([Object.freeze(game(1, 'a', 'b', 'DRAW'))]),
      }),
    ).not.toThrow();
  });
});
