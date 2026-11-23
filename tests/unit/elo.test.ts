import { describe, expect, it } from 'vitest';
import { DEFAULT_K_FACTOR, expectedScore, ratingChange, resolveKFactor } from '../../src/domain/elo/elo.js';

describe('[RF28] expectedScore', () => {
  it('iguales esperan la mitad de los puntos', () => {
    expect(expectedScore(1500, 1500)).toBe(0.5);
  });

  it('400 puntos de diferencia: 10/11 para el favorito y 1/11 para el otro', () => {
    expect(expectedScore(1600, 1200)).toBeCloseTo(10 / 11, 10);
    expect(expectedScore(1200, 1600)).toBeCloseTo(1 / 11, 10);
  });

  it('la esperanza de ambos jugadores suma 1', () => {
    for (const [a, b] of [
      [1800, 1500],
      [1000, 2200],
      [1450, 1451],
    ] as const) {
      expect(expectedScore(a, b) + expectedScore(b, a)).toBeCloseTo(1, 12);
    }
  });

  it('crece con la diferencia de rating a favor', () => {
    expect(expectedScore(1700, 1500)).toBeGreaterThan(expectedScore(1600, 1500));
    expect(expectedScore(1600, 1500)).toBeGreaterThan(0.5);
  });
});

describe('[RF28] ratingChange: tabla de referencia con un decimal', () => {
  // Una sola partida entre iguales (1500 vs 1500): K × (resultado - 0.5)
  it.each([
    [40, 1, 20],
    [40, 0, -20],
    [30, 1, 15],
    [30, 0, -15],
    [20, 1, 10],
    [20, 0, -10],
    [10, 1, 5],
    [10, 0, -5],
  ] as const)('K = %i, resultado %f entre iguales → %f', (k, score, expected) => {
    const result = ratingChange({ rating: 1500, k, games: [{ opponentRating: 1500, score }] });
    expect(result.change).toBe(expected);
  });

  it('las tablas entre iguales no mueven el rating y no devuelven -0', () => {
    const result = ratingChange({ rating: 1500, k: 20, games: [{ opponentRating: 1500, score: 0.5 }] });
    expect(result.change).toBe(0);
    expect(Object.is(result.change, -0)).toBe(false);
  });

  // El de menor rating (1200) contra uno de 1600: esperanza 1/11
  it.each([
    [40, 36.4],
    [30, 27.3],
    [20, 18.2],
    [10, 9.1],
  ] as const)('K = %i: el de menor rating gana contra 400 puntos más → +%f', (k, expected) => {
    expect(ratingChange({ rating: 1200, k, games: [{ opponentRating: 1600, score: 1 }] }).change).toBe(expected);
  });

  it('el favorito que gana suma poco y el que pierde resta mucho', () => {
    expect(ratingChange({ rating: 1600, k: 20, games: [{ opponentRating: 1200, score: 1 }] }).change).toBe(1.8);
    expect(ratingChange({ rating: 1600, k: 20, games: [{ opponentRating: 1200, score: 0 }] }).change).toBe(-18.2);
  });

  it('las tablas contra un rival más fuerte suman y contra uno más débil restan', () => {
    expect(ratingChange({ rating: 1200, k: 20, games: [{ opponentRating: 1600, score: 0.5 }] }).change).toBe(8.2);
    expect(ratingChange({ rating: 1600, k: 20, games: [{ opponentRating: 1200, score: 0.5 }] }).change).toBe(-8.2);
  });

  it('suma las partidas antes de redondear (25.19494… → 25.2)', () => {
    const result = ratingChange({
      rating: 1500,
      k: 20,
      games: [
        { opponentRating: 1500, score: 1 },
        { opponentRating: 1500, score: 1 },
        { opponentRating: 1700, score: 0.5 },
      ],
    });
    expect(result.change).toBe(25.2);
    expect(result.ratedGames).toBe(3);
    expect(result.unratedGames).toBe(0);
  });

  it('sin partidas el cambio es 0', () => {
    expect(ratingChange({ rating: 1500, k: 20, games: [] })).toEqual({ change: 0, ratedGames: 0, unratedGames: 0 });
  });

  it('una partida sin rating del rival o sin rival (descanso) no cuenta y se informa', () => {
    const result = ratingChange({
      rating: 1500,
      k: 20,
      games: [
        { opponentRating: 1500, score: 1 },
        { opponentRating: null, score: 1 },
        { opponentRating: null, score: 0 },
      ],
    });
    expect(result.change).toBe(10);
    expect(result.ratedGames).toBe(1);
    expect(result.unratedGames).toBe(2);
  });

  it('solo partidas sin valorar: cambio 0 y todas informadas', () => {
    expect(ratingChange({ rating: 1500, k: 20, games: [{ opponentRating: null, score: 1 }] })).toEqual({
      change: 0,
      ratedGames: 0,
      unratedGames: 1,
    });
  });

  it('un factor K no positivo es un error de programación', () => {
    expect(() => ratingChange({ rating: 1500, k: 0, games: [] })).toThrow(RangeError);
    expect(() => ratingChange({ rating: 1500, k: -10, games: [] })).toThrow(RangeError);
    expect(() => ratingChange({ rating: 1500, k: Number.NaN, games: [] })).toThrow(RangeError);
  });

  it('no modifica los datos de entrada', () => {
    const games = Object.freeze([Object.freeze({ opponentRating: 1500, score: 1 as const })]);
    expect(() => ratingChange({ rating: 1500, k: 20, games })).not.toThrow();
  });
});

describe('[RF28] resolveKFactor: sin factor asignado se usa 20', () => {
  it('un factor nulo vale 20', () => {
    expect(DEFAULT_K_FACTOR).toBe(20);
    expect(resolveKFactor(null)).toBe(20);
  });

  it('un factor definido se respeta', () => {
    expect(resolveKFactor(40)).toBe(40);
    expect(resolveKFactor(10)).toBe(10);
  });
});
