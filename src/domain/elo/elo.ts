// Variación de rating Elo

// Factor K cuando el jugador no tiene uno asignado
export const DEFAULT_K_FACTOR = 20;

export const resolveKFactor = (k: number | null): number => k ?? DEFAULT_K_FACTOR;

// Puntos que se esperan de un jugador frente a un rival según la diferencia de rating
export function expectedScore(rating: number, opponentRating: number): number {
  return 1 / (1 + 10 ** ((opponentRating - rating) / 400));
}

export interface EloGame {
  // null: el jugador no tuvo rival (descanso) o el rival no tiene rating; la partida no cuenta
  opponentRating: number | null;
  score: 0 | 0.5 | 1;
}

export interface RatingChangeInput {
  rating: number;
  k: number;
  games: readonly EloGame[];
}

export interface RatingChange {
  // Suma de K × (resultado − esperado) de las partidas valoradas, redondeada a un decimal
  change: number;
  ratedGames: number;
  unratedGames: number;
}

const roundToOneDecimal = (value: number): number => {
  const rounded = Math.round(value * 10) / 10;
  // Evita devolver -0 cuando una pérdida minúscula se redondea a cero
  return rounded === 0 ? 0 : rounded;
};

export function ratingChange({ rating, k, games }: RatingChangeInput): RatingChange {
  if (!(k > 0)) throw new RangeError('El factor K debe ser un número positivo');

  let total = 0;
  let ratedGames = 0;
  let unratedGames = 0;
  for (const game of games) {
    if (game.opponentRating === null) {
      unratedGames += 1;
      continue;
    }
    ratedGames += 1;
    total += k * (game.score - expectedScore(rating, game.opponentRating));
  }
  return { change: roundToOneDecimal(total), ratedGames, unratedGames };
}
