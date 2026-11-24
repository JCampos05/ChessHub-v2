import { describe, expect, it } from 'vitest';
import {
  averageGameDuration,
  buildAnalytics,
  gamesPerRound,
  honorRoll,
  playerPerformance,
  playersByClub,
  playersByFederation,
  ratingDistribution,
  registrationsByCategory,
  resultsSplit,
  type AnalyticsInput,
} from '../../../src/domain/reports/analytics.js';

const input: AnalyticsInput = {
  players: [
    { id: 'a', clubCode: 'AJE', federation: 'MEX', rating: 1500 },
    { id: 'b', clubCode: null, federation: 'MEX', rating: null },
  ],
  games: [
    { tournamentId: 't1', roundNumber: 1, result: 'WHITE_WINS', roundStartedAt: new Date('2026-11-23T10:00:00.000Z'), playedAt: new Date('2026-11-23T10:30:00.000Z') },
    { tournamentId: 't1', roundNumber: 2, result: 'PENDING', roundStartedAt: null, playedAt: null },
  ],
  registrations: [
    { tournamentId: 't1', categoryId: 'c1', playerId: 'a', status: 'ACTIVE' },
    { tournamentId: 't1', categoryId: 'c1', playerId: 'b', status: 'CANCELLED' },
  ],
  history: [{ roundNumber: 1, whiteId: 'a', blackId: 'b', result: 'WHITE_WINS' }],
  tournaments: [
    {
      tournamentId: 't1',
      status: 'FINISHED',
      standings: [
        { playerId: 'a', position: 1, points: 1, tiebreaks: {}, categoryId: 'c1' },
        { playerId: 'b', position: 2, points: 0, tiebreaks: {}, categoryId: 'c1' },
      ],
    },
  ],
};

describe('[RF28] buildAnalytics reúne todas las agregaciones', () => {
  it('cada sección es el resultado de su función', () => {
    const result = buildAnalytics(input);

    expect(result).toEqual({
      clubs: playersByClub(input.players),
      federations: playersByFederation(input.players),
      ratings: ratingDistribution(input.players),
      results: resultsSplit(input.games),
      rounds: gamesPerRound(input.games),
      duration: averageGameDuration(input.games),
      registrations: registrationsByCategory(input.registrations),
      performance: playerPerformance(input.history),
      honor: honorRoll(input.tournaments),
    });
  });

  it('con datos conocidos los valores son los esperados', () => {
    const result = buildAnalytics(input);

    expect(result.results).toEqual({ whiteWins: 1, blackWins: 0, draws: 0, pending: 1, played: 1 });
    expect(result.duration).toEqual({ averageMinutes: 30, games: 1 });
    expect(result.registrations).toEqual([{ tournamentId: 't1', categoryId: 'c1', active: 1, cancelled: 1 }]);
    expect(result.honor[0]?.podium.map((entry) => entry.playerId)).toEqual(['a', 'b']);
  });

  it('sin datos todas las secciones están vacías', () => {
    const empty = buildAnalytics({ players: [], games: [], registrations: [], history: [], tournaments: [] });

    expect(empty.clubs).toEqual([]);
    expect(empty.ratings).toEqual({ buckets: [], unrated: 0 });
    expect(empty.results.played).toBe(0);
    expect(empty.duration.averageMinutes).toBeNull();
    expect(empty.honor).toEqual([]);
  });
});
