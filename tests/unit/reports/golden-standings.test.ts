import { describe, expect, it } from 'vitest';
import { buildStats } from '../../../src/domain/tiebreaks/criteria.js';
import { rankStandings } from '../../../src/domain/tiebreaks/standings.js';
import type { GameOutcome, PlayedPairing } from '../../../src/domain/swiss/scores.js';

const game = (roundNumber: number, whiteId: string, blackId: string | null, result: GameOutcome): PlayedPairing => ({
  roundNumber,
  whiteId,
  blackId,
  result,
});

const folios = (...ids: string[]) => ids.map((id, index) => ({ id, folio: index + 1 }));
const summary = (rows: ReturnType<typeof rankStandings>) =>
  rows.map((row) => [row.playerId, row.position, row.points] as const);

// Mini-torneo de seis jugadores y tres rondas, calculado a mano.
//
//   R1: p1 (blancas) gana a p2 / p3 y p4 tablas / p6 (negras) gana a p5
//   R2: p1 y p6 tablas        / p2 gana a p3     / p4 gana a p5
//   R3: p1 y p4 tablas        / p2 gana a p5     / p6 (negras) gana a p3
//
// Puntos finales: p6 = 2.5 / p1 = p2 = p4 = 2 / p3 = 0.5 / p5 = 0
//
// Rivales y puntos obtenidos contra cada uno:
//   p1: p2 (1), p6 (0.5), p4 (0.5)      p2: p1 (0), p3 (1), p5 (1)
//   p3: p4 (0.5), p2 (0), p6 (0)        p4: p3 (0.5), p5 (1), p1 (0.5)
const GOLDEN_PLAYERS = folios('p1', 'p2', 'p3', 'p4', 'p5', 'p6');
const GOLDEN_HISTORY = [
  game(1, 'p1', 'p2', 'WHITE_WINS'),
  game(1, 'p3', 'p4', 'DRAW'),
  game(1, 'p5', 'p6', 'BLACK_WINS'),
  game(2, 'p1', 'p6', 'DRAW'),
  game(2, 'p2', 'p3', 'WHITE_WINS'),
  game(2, 'p4', 'p5', 'WHITE_WINS'),
  game(3, 'p1', 'p4', 'DRAW'),
  game(3, 'p2', 'p5', 'WHITE_WINS'),
  game(3, 'p3', 'p6', 'BLACK_WINS'),
];

describe('[RF-RES-06][RF-RES-07] prueba dorada: tabla final con los desempates por omisión', () => {
  const table = rankStandings(GOLDEN_PLAYERS, GOLDEN_HISTORY);

  it('ordena por puntos: p6, el grupo de dos puntos, p3 y p5', () => {
    expect(summary(table)).toEqual([
      ['p6', 1, 2.5],
      ['p1', 2, 2],
      ['p4', 3, 2],
      ['p2', 4, 2],
      ['p3', 5, 0.5],
      ['p5', 6, 0],
    ]);
  });

  it('Buchholz separa a p1 de p2 y p4 (suma de los puntos de los rivales)', () => {
    // p1: p2 (2) + p6 (2.5) + p4 (2) = 6.5 / p2: p1 (2) + p3 (0.5) + p5 (0) = 2.5 / p4: p3 (0.5) + p5 (0) + p1 (2) = 2.5
    const byPlayer = new Map(table.map((row) => [row.playerId, row.tiebreaks]));

    expect(byPlayer.get('p1')).toEqual({ BUCHHOLZ: 6.5 });
    expect(byPlayer.get('p2')?.BUCHHOLZ).toBe(2.5);
    expect(byPlayer.get('p4')?.BUCHHOLZ).toBe(2.5);
  });

  it('el corte 1 no separa a p2 de p4 y Sonneborn-Berger sí, a favor de p4', () => {
    // Corte 1: p2: (2 + 0.5 + 0) − 0 = 2.5 / p4: (0.5 + 0 + 2) − 0 = 2.5 → empate
    // Sonneborn-Berger: p2: 0×2 + 1×0.5 + 1×0 = 0.5 / p4: 0.5×0.5 + 1×0 + 0.5×2 = 1.25
    const byPlayer = new Map(table.map((row) => [row.playerId, row.tiebreaks]));

    expect(byPlayer.get('p2')).toEqual({ BUCHHOLZ: 2.5, BUCHHOLZ_CUT1: 2.5, SONNEBORN_BERGER: 0.5 });
    expect(byPlayer.get('p4')).toEqual({ BUCHHOLZ: 2.5, BUCHHOLZ_CUT1: 2.5, SONNEBORN_BERGER: 1.25 });
  });

  it('quien no estuvo empatado no tiene desempates registrados', () => {
    const byPlayer = new Map(table.map((row) => [row.playerId, row.tiebreaks]));

    expect(byPlayer.get('p6')).toEqual({});
    expect(byPlayer.get('p3')).toEqual({});
    expect(byPlayer.get('p5')).toEqual({});
  });

  it('el orden de entrada de los jugadores y de las partidas no cambia la tabla', () => {
    const shuffledPlayers = [...GOLDEN_PLAYERS].reverse();
    const shuffledHistory = [...GOLDEN_HISTORY].reverse();

    expect(rankStandings(shuffledPlayers, shuffledHistory)).toEqual(table);
  });
});

describe('[RF-RES-07] cada desempate con un orden propio', () => {
  it('victorias: p2 (2) pasa a p1 y p4 (1 cada uno), que quedan empatados', () => {
    // Victorias: p1 gana solo a p2 / p2 gana a p3 y p5 / p4 gana solo a p5
    const rows = rankStandings(GOLDEN_PLAYERS, GOLDEN_HISTORY, ['WINS']);

    expect(summary(rows)).toEqual([
      ['p6', 1, 2.5],
      ['p2', 2, 2],
      ['p1', 3, 2],
      ['p4', 3, 2],
      ['p3', 5, 0.5],
      ['p5', 6, 0],
    ]);
    expect(rows.find((row) => row.playerId === 'p2')?.tiebreaks).toEqual({ WINS: 2 });
    expect(rows.find((row) => row.playerId === 'p1')?.tiebreaks).toEqual({ WINS: 1 });
  });

  it('Buchholz corte 1 con orden propio: p1 (6.5 − 2 = 4.5) supera a p2 y p4 (2.5)', () => {
    const rows = rankStandings(GOLDEN_PLAYERS, GOLDEN_HISTORY, ['BUCHHOLZ_CUT1']);

    expect(rows.map((row) => row.playerId)).toEqual(['p6', 'p1', 'p2', 'p4', 'p3', 'p5']);
    expect(rows.find((row) => row.playerId === 'p1')?.tiebreaks).toEqual({ BUCHHOLZ_CUT1: 4.5 });
  });

  it('enfrentamiento directo no aplica si no todos los empatados se enfrentaron (p2 y p4 nunca jugaron)', () => {
    const rows = rankStandings(GOLDEN_PLAYERS, GOLDEN_HISTORY, ['DIRECT_ENCOUNTER']);

    expect(summary(rows)).toEqual([
      ['p6', 1, 2.5],
      ['p1', 2, 2],
      ['p2', 2, 2],
      ['p4', 2, 2],
      ['p3', 5, 0.5],
      ['p5', 6, 0],
    ]);
    expect(rows.every((row) => row.tiebreaks.DIRECT_ENCOUNTER === undefined)).toBe(true);
  });

  it('enfrentamiento directo: si todos se enfrentaron, cuentan los puntos entre ellos', () => {
    // a: gana a b, pierde con c / b: pierde con a, gana a d / c: gana a d y a a / d: pierde con c y con b
    // a = b = 1 punto; entre ellos a ganó 1-0
    const players = folios('a', 'b', 'c', 'd');
    const history = [
      game(1, 'a', 'b', 'WHITE_WINS'),
      game(1, 'c', 'd', 'WHITE_WINS'),
      game(2, 'c', 'a', 'WHITE_WINS'),
      game(2, 'b', 'd', 'WHITE_WINS'),
    ];

    const rows = rankStandings(players, history, ['DIRECT_ENCOUNTER']);

    expect(summary(rows)).toEqual([
      ['c', 1, 2],
      ['a', 2, 1],
      ['b', 3, 1],
      ['d', 4, 0],
    ]);
    expect(rows.find((row) => row.playerId === 'a')?.tiebreaks).toEqual({ DIRECT_ENCOUNTER: 1 });
    expect(rows.find((row) => row.playerId === 'b')?.tiebreaks).toEqual({ DIRECT_ENCOUNTER: 0 });
  });

  it('un empate exacto comparte posición y el siguiente salta (1, 1, 3)', () => {
    const players = folios('a', 'b', 'c');
    const history = [game(1, 'a', 'b', 'DRAW'), game(2, 'a', 'c', 'WHITE_WINS'), game(3, 'b', 'c', 'WHITE_WINS')];

    // a y b: 1.5 puntos, rivales y resultados simétricos; c: 0
    const rows = rankStandings(players, history, []);

    expect(summary(rows)).toEqual([
      ['a', 1, 1.5],
      ['b', 1, 1.5],
      ['c', 3, 0],
    ]);
  });
});

describe('[RF-RES-06] el descanso (bye): suma su punto y no aporta rival', () => {
  // R1: a gana a b / c y d tablas / e descansa
  // R2: a y e tablas / c gana a b / d descansa
  // Puntos: a = 1.5 / c = 1.5 / d = 0.5 + 1 = 1.5 / e = 1 + 0.5 = 1.5 / b = 0
  const players = folios('a', 'b', 'c', 'd', 'e');
  const history = [
    game(1, 'a', 'b', 'WHITE_WINS'),
    game(1, 'c', 'd', 'DRAW'),
    game(1, 'e', null, 'PENDING'),
    game(2, 'a', 'e', 'DRAW'),
    game(2, 'b', 'c', 'BLACK_WINS'),
    game(2, 'd', null, 'PENDING'),
  ];

  it('suma un punto completo a quien descansa', () => {
    const rows = rankStandings(players, history);

    expect(rows.filter((row) => row.points === 1.5).map((row) => row.playerId).sort()).toEqual(['a', 'c', 'd', 'e']);
    expect(rows.find((row) => row.playerId === 'b')?.points).toBe(0);
  });

  it('no aporta rival: el descanso no es una partida jugada de quien lo recibe', () => {
    const stats = buildStats(history);

    // d y e tienen dos rondas pero una sola partida jugada
    expect(stats.get('d')?.games).toHaveLength(1);
    expect(stats.get('e')?.games).toHaveLength(1);
    expect(stats.get('a')?.games).toHaveLength(2);
  });

  it('Buchholz y Sonneborn-Berger solo suman rivales reales (sin oponente virtual de FIDE)', () => {
    // Buchholz: a = b (0) + e (1.5) = 1.5 / c = d (1.5) + b (0) = 1.5 / d = c (1.5) / e = a (1.5)
    // Con un oponente virtual, d y e valdrían más que a y c; aquí los cuatro son iguales
    // Corte 1: a = 1.5 − 0 = 1.5 / c = 1.5 / d = 1.5 − 1.5 = 0 / e = 0 → a y c quedan sobre d y e
    // Sonneborn-Berger: a = 1×0 + 0.5×1.5 = 0.75 / c = 0.5×1.5 + 1×0 = 0.75 / d = 0.5×1.5 = 0.75 / e = 0.5×1.5 = 0.75
    const rows = rankStandings(players, history);
    const byPlayer = new Map(rows.map((row) => [row.playerId, row]));

    expect(byPlayer.get('a')?.tiebreaks).toMatchObject({ BUCHHOLZ: 1.5, BUCHHOLZ_CUT1: 1.5, SONNEBORN_BERGER: 0.75 });
    expect(byPlayer.get('c')?.tiebreaks).toMatchObject({ BUCHHOLZ: 1.5, BUCHHOLZ_CUT1: 1.5, SONNEBORN_BERGER: 0.75 });
    expect(byPlayer.get('d')?.tiebreaks).toMatchObject({ BUCHHOLZ: 1.5, BUCHHOLZ_CUT1: 0, SONNEBORN_BERGER: 0.75 });
    expect(byPlayer.get('e')?.tiebreaks).toMatchObject({ BUCHHOLZ: 1.5, BUCHHOLZ_CUT1: 0, SONNEBORN_BERGER: 0.75 });
    expect(summary(rows)).toEqual([
      ['a', 1, 1.5],
      ['c', 1, 1.5],
      ['d', 3, 1.5],
      ['e', 3, 1.5],
      ['b', 5, 0],
    ]);
  });

  it('mover el descanso de ronda no cambia el Buchholz de nadie más', () => {
    // Tres jugadores y los mismos tres emparejamientos en distinto orden de rondas
    const trio = folios('a', 'b', 'c');
    const first = [
      game(1, 'a', 'b', 'WHITE_WINS'),
      game(1, 'c', null, 'PENDING'),
      game(2, 'c', 'b', 'WHITE_WINS'),
      game(2, 'a', null, 'PENDING'),
      game(3, 'a', 'c', 'DRAW'),
      game(3, 'b', null, 'PENDING'),
    ];
    const swapped = [
      game(1, 'c', 'b', 'WHITE_WINS'),
      game(1, 'a', null, 'PENDING'),
      game(2, 'a', 'b', 'WHITE_WINS'),
      game(2, 'c', null, 'PENDING'),
      game(3, 'a', 'c', 'DRAW'),
      game(3, 'b', null, 'PENDING'),
    ];

    const before = rankStandings(trio, first);
    const after = rankStandings(trio, swapped);

    // a y c: 2.5 puntos; b: 1. Buchholz de a = b (1) + c (2.5) = 3.5; el de c, igual
    expect(summary(before)).toEqual(summary(after));
    for (const rows of [before, after]) {
      expect(rows.find((row) => row.playerId === 'a')?.tiebreaks.BUCHHOLZ).toBe(3.5);
      expect(rows.find((row) => row.playerId === 'c')?.tiebreaks.BUCHHOLZ).toBe(3.5);
    }
  });
});
