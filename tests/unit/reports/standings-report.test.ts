import { describe, expect, it } from 'vitest';
import { buildStandingsReport } from '../../../src/domain/reports/standings-report.js';
import type { ReportPlayer } from '../../../src/domain/reports/types.js';
import { rankStandings } from '../../../src/domain/tiebreaks/standings.js';
import type { GameOutcome, PlayedPairing } from '../../../src/domain/swiss/scores.js';

const game = (roundNumber: number, whiteId: string, blackId: string | null, result: GameOutcome): PlayedPairing => ({
  roundNumber,
  whiteId,
  blackId,
  result,
});

const player = (id: string, folio: number, categoryId: string | null): ReportPlayer => ({ id, folio, categoryId });

// Cuatro jugadores, dos rondas. a: 1.5, c: 1.5, b: 1, d: 0; entre a y c desempata el Buchholz (2.5 contra 1.5)
const PLAYERS = [player('a', 1, 'X'), player('b', 2, 'Y'), player('c', 3, 'Y'), player('d', 4, 'X')];
const HISTORY = [
  game(1, 'a', 'b', 'WHITE_WINS'),
  game(1, 'c', 'd', 'WHITE_WINS'),
  game(2, 'a', 'c', 'DRAW'),
  game(2, 'b', 'd', 'WHITE_WINS'),
];

describe('[RF-RES-06][RF-RES-07] clasificación general', () => {
  it('coincide con rankStandings y agrega la categoría de cada jugador', () => {
    const report = buildStandingsReport({ players: PLAYERS, history: HISTORY });
    const reference = rankStandings(PLAYERS, HISTORY);

    expect(report.map(({ categoryId: _category, ...standing }) => standing)).toEqual(reference);
    expect(report.map((row) => [row.playerId, row.categoryId])).toEqual([
      ['a', 'X'],
      ['c', 'Y'],
      ['b', 'Y'],
      ['d', 'X'],
    ]);
  });

  it('ordena por puntos y desempata con Buchholz entre a y c', () => {
    const report = buildStandingsReport({ players: PLAYERS, history: HISTORY });

    expect(report.map((row) => [row.playerId, row.position, row.points])).toEqual([
      ['a', 1, 1.5],
      ['c', 2, 1.5],
      ['b', 3, 1],
      ['d', 4, 0],
    ]);
    expect(report[0]?.tiebreaks).toEqual({ BUCHHOLZ: 2.5 });
    expect(report[1]?.tiebreaks).toEqual({ BUCHHOLZ: 1.5 });
  });

  it('el orden de desempates recibido se aplica (sin criterios, gana el folio menor)', () => {
    const inverted = [player('a', 3, 'X'), player('b', 2, 'Y'), player('c', 1, 'Y'), player('d', 4, 'X')];

    const byDefault = buildStandingsReport({ players: inverted, history: HISTORY });
    const withoutCriteria = buildStandingsReport({ players: inverted, history: HISTORY, order: [] });

    expect(byDefault.map((row) => row.playerId)).toEqual(['a', 'c', 'b', 'd']);
    expect(withoutCriteria.map((row) => row.playerId)).toEqual(['c', 'a', 'b', 'd']);
    // Sin criterios nadie queda separado: a y c comparten posición
    expect(withoutCriteria.slice(0, 2).map((row) => row.position)).toEqual([1, 1]);
  });

  it('un jugador sin partidas aparece con 0 puntos al final', () => {
    const report = buildStandingsReport({ players: [...PLAYERS, player('e', 5, null)], history: HISTORY });

    const last = report[report.length - 1];
    expect(last).toMatchObject({ playerId: 'e', points: 0, position: 5, categoryId: null });
  });

  it('sin jugadores devuelve una lista vacía', () => {
    expect(buildStandingsReport({ players: [], history: [] })).toEqual([]);
  });

  it('un jugador repetido cuenta una vez y conserva la primera categoría', () => {
    const repeated = [player('a', 1, 'X'), player('a', 1, 'Z'), player('b', 2, 'Y')];

    const report = buildStandingsReport({ players: repeated, history: [game(1, 'a', 'b', 'WHITE_WINS')] });

    expect(report.map((row) => [row.playerId, row.categoryId])).toEqual([
      ['a', 'X'],
      ['b', 'Y'],
    ]);
  });

  it('es determinista: el mismo resultado sin importar el orden de entrada', () => {
    const shuffledPlayers = [PLAYERS[3]!, PLAYERS[0]!, PLAYERS[2]!, PLAYERS[1]!];
    const shuffledHistory = [HISTORY[3]!, HISTORY[1]!, HISTORY[0]!, HISTORY[2]!];

    expect(buildStandingsReport({ players: shuffledPlayers, history: shuffledHistory })).toEqual(
      buildStandingsReport({ players: PLAYERS, history: HISTORY }),
    );
  });

  it('no modifica los datos de entrada', () => {
    const players = Object.freeze(PLAYERS.map((p) => Object.freeze({ ...p })));
    const history = Object.freeze(HISTORY.map((p) => Object.freeze({ ...p })));

    expect(() => buildStandingsReport({ players, history, categoryId: 'Y' })).not.toThrow();
  });
});

describe('[RF-RES-07] clasificación por categoría', () => {
  it('conserva puntos y desempates globales y renumera la posición dentro de la categoría', () => {
    const categoryY = buildStandingsReport({ players: PLAYERS, history: HISTORY, categoryId: 'Y' });

    // Globalmente c es 2.do y b 3.ero; en la categoría Y son 1.ro y 2.do
    expect(categoryY.map((row) => [row.playerId, row.position, row.points])).toEqual([
      ['c', 1, 1.5],
      ['b', 2, 1],
    ]);
    expect(categoryY[0]?.tiebreaks).toEqual({ BUCHHOLZ: 1.5 });
  });

  it('cada categoría se numera por separado', () => {
    const categoryX = buildStandingsReport({ players: PLAYERS, history: HISTORY, categoryId: 'X' });

    expect(categoryX.map((row) => [row.playerId, row.position])).toEqual([
      ['a', 1],
      ['d', 2],
    ]);
  });

  it('una categoría sin jugadores devuelve una lista vacía', () => {
    expect(buildStandingsReport({ players: PLAYERS, history: HISTORY, categoryId: 'inexistente' })).toEqual([]);
  });

  it('los empatados de la categoría comparten posición y el siguiente salta (1, 2, 2)', () => {
    // a: 2, d: 1, b y c: 0.5 empatados en todo (nunca se enfrentaron): posiciones globales 1, 2, 3, 3
    const players = [player('a', 1, 'X'), player('b', 2, 'X'), player('c', 3, 'X'), player('d', 4, 'X')];
    const history = [
      game(1, 'a', 'b', 'WHITE_WINS'),
      game(1, 'c', 'd', 'DRAW'),
      game(2, 'a', 'c', 'WHITE_WINS'),
      game(2, 'b', 'd', 'DRAW'),
    ];

    const all = buildStandingsReport({ players, history });
    expect(all.map((row) => [row.playerId, row.position])).toEqual([
      ['a', 1],
      ['d', 2],
      ['b', 3],
      ['c', 3],
    ]);

    const subset = buildStandingsReport({
      players: [player('a', 1, 'X'), player('b', 2, 'X'), player('c', 3, 'X'), player('d', 4, 'Y')],
      history,
      categoryId: 'X',
    });
    expect(subset.map((row) => [row.playerId, row.position])).toEqual([
      ['a', 1],
      ['b', 2],
      ['c', 2],
    ]);
  });

  it('empatados en todo comparten la primera posición de su categoría', () => {
    // Dos tablas: los cuatro quedan idénticos en puntos y desempates
    const players = [player('a', 1, 'X'), player('b', 2, 'Y'), player('c', 3, 'X'), player('d', 4, 'Y')];
    const history = [game(1, 'a', 'b', 'DRAW'), game(1, 'c', 'd', 'DRAW')];

    const categoryX = buildStandingsReport({ players, history, categoryId: 'X' });

    expect(categoryX.map((row) => [row.playerId, row.position])).toEqual([
      ['a', 1],
      ['c', 1],
    ]);
  });

  it('un jugador sin categoría solo aparece en la clasificación general', () => {
    const players = [player('a', 1, null), player('b', 2, 'X')];
    const history = [game(1, 'a', 'b', 'WHITE_WINS')];

    expect(buildStandingsReport({ players, history }).map((row) => row.playerId)).toEqual(['a', 'b']);
    expect(buildStandingsReport({ players, history, categoryId: 'X' }).map((row) => row.playerId)).toEqual(['b']);
  });
});
