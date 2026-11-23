import { describe, expect, it } from 'vitest';
import {
  averageGameDuration,
  gamesPerRound,
  playersByClub,
  playersByFederation,
  ratingDistribution,
  registrationsByCategory,
  resultsSplit,
  type AnalyticsGame,
  type AnalyticsPlayer,
  type AnalyticsRegistration,
} from '../../../src/domain/reports/analytics.js';

const player = (id: string, clubCode: string | null, federation: string, rating: number | null): AnalyticsPlayer => ({
  id,
  clubCode,
  federation,
  rating,
});

const game = (overrides: Partial<AnalyticsGame> = {}): AnalyticsGame => ({
  tournamentId: 't1',
  roundNumber: 1,
  result: 'WHITE_WINS',
  roundStartedAt: null,
  playedAt: null,
  ...overrides,
});

describe('[RF28] jugadores por club y por federación', () => {
  const players = [
    player('p1', 'AJE', 'MEX', 1500),
    player('p2', 'AJE', 'MEX', 1600),
    player('p3', 'BTO', 'MEX', null),
    player('p4', null, 'USA', 1800),
    player('p5', null, 'MEX', 1200),
  ];

  it('cuenta por club de mayor a menor; entre iguales, «sin club» va después de los nombrados', () => {
    expect(playersByClub(players)).toEqual([
      { club: 'AJE', count: 2 },
      { club: null, count: 2 },
      { club: 'BTO', count: 1 },
    ]);
  });

  it('a igual cantidad ordena por nombre y los sin club van al final', () => {
    expect(playersByClub([player('a', 'ZZZ', 'MEX', null), player('b', 'AAA', 'MEX', null), player('c', null, 'MEX', null)])).toEqual([
      { club: 'AAA', count: 1 },
      { club: 'ZZZ', count: 1 },
      { club: null, count: 1 },
    ]);
  });

  it('cuenta por federación, de mayor a menor', () => {
    expect(playersByFederation(players)).toEqual([
      { federation: 'MEX', count: 4 },
      { federation: 'USA', count: 1 },
    ]);
  });

  it('sin jugadores devuelve listas vacías', () => {
    expect(playersByClub([])).toEqual([]);
    expect(playersByFederation([])).toEqual([]);
  });
});

describe('[RF28] distribución de rating en cubetas de 200', () => {
  it('respeta los límites exactos: 1399, 1400, 1599 y 1600', () => {
    const result = ratingDistribution([
      player('a', null, 'MEX', 1399),
      player('b', null, 'MEX', 1400),
      player('c', null, 'MEX', 1599),
      player('d', null, 'MEX', 1600),
    ]);

    expect(result.buckets).toEqual([
      { from: 1200, to: 1399, count: 1 },
      { from: 1400, to: 1599, count: 2 },
      { from: 1600, to: 1799, count: 1 },
    ]);
    expect(result.unrated).toBe(0);
  });

  it('agrupa los decimales por su parte entera (1599.9 sigue en la cubeta de 1400)', () => {
    const result = ratingDistribution([player('a', null, 'MEX', 1599.9), player('b', null, 'MEX', 1450.5)]);

    expect(result.buckets).toEqual([{ from: 1400, to: 1599, count: 2 }]);
  });

  it('los jugadores sin rating se cuentan aparte y no crean cubeta', () => {
    const result = ratingDistribution([player('a', null, 'MEX', null), player('b', null, 'MEX', 800), player('c', null, 'MEX', 0)]);

    expect(result.unrated).toBe(1);
    expect(result.buckets).toEqual([
      { from: 0, to: 199, count: 1 },
      { from: 800, to: 999, count: 1 },
    ]);
  });

  it('las cubetas salen de menor a mayor y solo las que tienen jugadores', () => {
    const result = ratingDistribution([player('a', null, 'MEX', 2200), player('b', null, 'MEX', 1000)]);

    expect(result.buckets.map((bucket) => bucket.from)).toEqual([1000, 2200]);
  });

  it('sin jugadores devuelve cubetas vacías y cero sin rating', () => {
    expect(ratingDistribution([])).toEqual({ buckets: [], unrated: 0 });
  });
});

describe('[RF28] resultados y partidas por ronda', () => {
  it('cuenta victorias de blancas, de negras, tablas y pendientes', () => {
    const games = [
      game({ result: 'WHITE_WINS' }),
      game({ result: 'WHITE_WINS' }),
      game({ result: 'BLACK_WINS' }),
      game({ result: 'DRAW' }),
      game({ result: 'PENDING' }),
    ];

    expect(resultsSplit(games)).toEqual({ whiteWins: 2, blackWins: 1, draws: 1, pending: 1, played: 4 });
  });

  it('sin partidas todo vale cero', () => {
    expect(resultsSplit([])).toEqual({ whiteWins: 0, blackWins: 0, draws: 0, pending: 0, played: 0 });
  });

  it('agrupa por número de ronda, suma los torneos y separa las jugadas de las pendientes', () => {
    const games = [
      game({ tournamentId: 't1', roundNumber: 2, result: 'DRAW' }),
      game({ tournamentId: 't1', roundNumber: 1, result: 'WHITE_WINS' }),
      game({ tournamentId: 't2', roundNumber: 1, result: 'PENDING' }),
      game({ tournamentId: 't2', roundNumber: 1, result: 'BLACK_WINS' }),
    ];

    expect(gamesPerRound(games)).toEqual([
      { roundNumber: 1, games: 3, played: 2 },
      { roundNumber: 2, games: 1, played: 1 },
    ]);
  });

  it('sin partidas no hay rondas', () => {
    expect(gamesPerRound([])).toEqual([]);
  });
});

describe('[RF28] duración media de las partidas', () => {
  const start = new Date('2026-11-23T10:00:00.000Z');

  it('promedia los minutos entre el inicio de la ronda y la fecha de la partida', () => {
    const result = averageGameDuration([
      game({ roundStartedAt: start, playedAt: new Date('2026-11-23T10:30:00.000Z') }),
      game({ roundStartedAt: start, playedAt: new Date('2026-11-23T10:45:00.000Z') }),
    ]);

    expect(result).toEqual({ averageMinutes: 37.5, games: 2 });
  });

  it('redondea a un decimal', () => {
    const result = averageGameDuration([
      game({ roundStartedAt: start, playedAt: new Date('2026-11-23T10:10:00.000Z') }),
      game({ roundStartedAt: start, playedAt: new Date('2026-11-23T10:10:00.000Z') }),
      game({ roundStartedAt: start, playedAt: new Date('2026-11-23T10:11:00.000Z') }),
    ]);

    expect(result).toEqual({ averageMinutes: 10.3, games: 3 });
  });

  it('ignora las partidas sin fecha, sin inicio de ronda o con fecha anterior al inicio', () => {
    const result = averageGameDuration([
      game({ roundStartedAt: start, playedAt: new Date('2026-11-23T10:20:00.000Z') }),
      game({ roundStartedAt: start, playedAt: null }),
      game({ roundStartedAt: null, playedAt: new Date('2026-11-23T10:20:00.000Z') }),
      game({ roundStartedAt: start, playedAt: new Date('2026-11-23T09:00:00.000Z') }),
    ]);

    expect(result).toEqual({ averageMinutes: 20, games: 1 });
  });

  it('una partida iniciada y jugada en el mismo instante dura 0 minutos', () => {
    expect(averageGameDuration([game({ roundStartedAt: start, playedAt: start })])).toEqual({ averageMinutes: 0, games: 1 });
  });

  it('sin datos el promedio es nulo, no cero', () => {
    expect(averageGameDuration([])).toEqual({ averageMinutes: null, games: 0 });
    expect(averageGameDuration([game()])).toEqual({ averageMinutes: null, games: 0 });
  });
});

describe('[RF28] inscripciones por torneo y categoría', () => {
  const registration = (
    tournamentId: string,
    categoryId: string,
    status: AnalyticsRegistration['status'],
  ): AnalyticsRegistration => ({ tournamentId, categoryId, playerId: `${tournamentId}-${categoryId}-${status}`, status });

  it('separa activas y canceladas por torneo y categoría, en orden estable', () => {
    const rows = registrationsByCategory([
      registration('t2', 'c1', 'ACTIVE'),
      registration('t1', 'c2', 'ACTIVE'),
      registration('t1', 'c1', 'ACTIVE'),
      registration('t1', 'c1', 'CANCELLED'),
      registration('t1', 'c1', 'ACTIVE'),
    ]);

    expect(rows).toEqual([
      { tournamentId: 't1', categoryId: 'c1', active: 2, cancelled: 1 },
      { tournamentId: 't1', categoryId: 'c2', active: 1, cancelled: 0 },
      { tournamentId: 't2', categoryId: 'c1', active: 1, cancelled: 0 },
    ]);
  });

  it('sin inscripciones devuelve una lista vacía', () => {
    expect(registrationsByCategory([])).toEqual([]);
  });
});

describe('[RF28] las agregaciones no modifican los datos de entrada', () => {
  it('aceptan estructuras congeladas', () => {
    const players = Object.freeze([Object.freeze(player('a', 'AJE', 'MEX', 1500))]);
    const games = Object.freeze([Object.freeze(game())]);
    const registrations = Object.freeze([Object.freeze({ tournamentId: 't1', categoryId: 'c1', playerId: 'a', status: 'ACTIVE' as const })]);

    expect(() => {
      playersByClub(players);
      playersByFederation(players);
      ratingDistribution(players);
      resultsSplit(games);
      gamesPerRound(games);
      averageGameDuration(games);
      registrationsByCategory(registrations);
    }).not.toThrow();
  });
});
