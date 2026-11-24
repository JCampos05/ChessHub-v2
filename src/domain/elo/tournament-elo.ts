import type { PlayedPairing } from '../swiss/scores.js';
import { ratingChange, resolveKFactor, type EloGame } from './elo.js';

export interface EloPlayer {
  id: string;
  // Rating vigente al inicio del torneo; null si el jugador no tenía
  rating: number | null;
  kFactor: number | null;
}

export interface TournamentEloInput {
  players: readonly EloPlayer[];
  history: readonly PlayedPairing[];
}

export interface PlayerEloChange {
  playerId: string;
  rating: number | null;
  kFactor: number;
  // null si el jugador no tenía rating: no se le calcula variación
  change: number | null;
  ratedGames: number;
  unratedGames: number;
}

// Variación de rating estimada de cada jugador en un torneo, con el rating que tenía al empezar.
// Las mesas sin resultado no cuentan; el descanso y los rivales sin rating se informan como partidas sin valorar
export function tournamentRatingChanges({ players, history }: TournamentEloInput): PlayerEloChange[] {
  const ratingOf = new Map(players.map((player) => [player.id, player.rating]));
  const games = new Map<string, EloGame[]>();
  const add = (id: string, game: EloGame) => games.set(id, [...(games.get(id) ?? []), game]);

  for (const pairing of history) {
    if (pairing.blackId === null) {
      add(pairing.whiteId, { opponentRating: null, score: 1 });
      continue;
    }
    if (pairing.result === 'PENDING') continue;

    const whiteScore = pairing.result === 'WHITE_WINS' ? 1 : pairing.result === 'DRAW' ? 0.5 : 0;
    add(pairing.whiteId, { opponentRating: ratingOf.get(pairing.blackId) ?? null, score: whiteScore });
    add(pairing.blackId, { opponentRating: ratingOf.get(pairing.whiteId) ?? null, score: (1 - whiteScore) as 0 | 0.5 | 1 });
  }

  const rows: PlayerEloChange[] = players.map((player) => {
    const own = games.get(player.id) ?? [];
    const kFactor = resolveKFactor(player.kFactor);
    if (player.rating === null) {
      return { playerId: player.id, rating: null, kFactor, change: null, ratedGames: 0, unratedGames: own.length };
    }
    const { change, ratedGames, unratedGames } = ratingChange({ rating: player.rating, k: kFactor, games: own });
    return { playerId: player.id, rating: player.rating, kFactor, change, ratedGames, unratedGames };
  });

  // De mayor a menor variación, los sin rating al final y a igualdad por identificador
  return rows.sort((a, b) => {
    if (a.change === null || b.change === null) {
      if (a.change === b.change) return a.playerId.localeCompare(b.playerId);
      return a.change === null ? 1 : -1;
    }
    return b.change - a.change || a.playerId.localeCompare(b.playerId);
  });
}
