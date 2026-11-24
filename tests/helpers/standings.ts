import type { Prisma } from '../../src/generated/prisma/client.js';
import { prisma } from './db.js';
import { makePlayer, makeRound, makeTournament } from './factories.js';

export type SeedResult = 'PENDING' | 'WHITE_WINS' | 'BLACK_WINS' | 'DRAW';

// Una mesa: black = null es un descanso (sin partida)
export interface SeedGame {
  round: number;
  white: string;
  black: string | null;
  result?: SeedResult;
}

export interface SeedOptions {
  // Clave de cada jugador; el folio es su posición en la lista (1, 2, 3…)
  players: readonly string[];
  // Categoría de cada jugador (por omisión «A»)
  categories?: Readonly<Record<string, string>>;
  games: readonly SeedGame[];
  tournament?: Partial<Prisma.TournamentUncheckedCreateInput>;
  roundStatus?: 'IN_PROGRESS' | 'FINISHED';
}

// Torneo con jugadores inscritos, rondas, mesas y resultados armados con Prisma, sin pasar por las reglas de alta
export async function seedStandings(options: SeedOptions) {
  const tournament = await makeTournament({ status: 'IN_PROGRESS', ...options.tournament });

  const categoryIds = new Map<string, string>();
  for (const key of options.players) {
    const label = options.categories?.[key] ?? 'A';
    if (categoryIds.has(label)) continue;
    const category = await prisma.category.create({ data: { name: `${label} · ${tournament.id}` } });
    await prisma.tournamentCategory.create({ data: { tournamentId: tournament.id, categoryId: category.id } });
    categoryIds.set(label, category.id);
  }

  const players: Record<string, Awaited<ReturnType<typeof makePlayer>>> = {};
  for (const [index, key] of options.players.entries()) {
    const player = await makePlayer({ fullName: `Jugador ${key} ${tournament.id}`, normalizedName: `jugador ${key} ${tournament.id}`, nameKey: `jugador ${key} ${tournament.id}` });
    players[key] = player;
    await prisma.registration.create({
      data: {
        tournamentId: tournament.id,
        categoryId: categoryIds.get(options.categories?.[key] ?? 'A')!,
        playerId: player.id,
        folio: index + 1,
      },
    });
  }
  await prisma.tournament.update({
    where: { id: tournament.id },
    data: { registeredCount: options.players.length, registrationCounter: options.players.length },
  });

  const roundStatus = options.roundStatus ?? 'FINISHED';
  const roundNumbers = [...new Set(options.games.map((game) => game.round))].sort((a, b) => a - b);
  for (const number of roundNumbers) {
    await makeRound(tournament.id, number, {
      status: roundStatus,
      startedAt: new Date('2026-12-05T10:00:00.000Z'),
      ...(roundStatus === 'FINISHED' ? { finishedAt: new Date('2026-12-05T12:00:00.000Z') } : {}),
    });
  }

  const boards = new Map<number, number>();
  for (const game of options.games) {
    const board = (boards.get(game.round) ?? 0) + 1;
    boards.set(game.round, board);
    const whitePlayerId = players[game.white]!.id;
    const blackPlayerId = game.black === null ? null : players[game.black]!.id;
    await prisma.pairing.create({
      data: {
        tournamentId: tournament.id,
        roundNumber: game.round,
        board,
        whitePlayerId,
        blackPlayerId,
        ...(blackPlayerId === null
          ? {}
          : {
              game: {
                create: {
                  tournamentId: tournament.id,
                  roundNumber: game.round,
                  whitePlayerId,
                  blackPlayerId,
                  result: game.result ?? 'PENDING',
                },
              },
            }),
      },
    });
  }

  const ids = Object.fromEntries(Object.entries(players).map(([key, player]) => [key, player.id])) as Record<string, string>;
  return { tournament, players, ids, categoryIds };
}

// Mini-torneo de seis jugadores y tres rondas, calculado a mano (misma tabla que la prueba dorada de dominio):
// p6 (2.5), p1 (2, Buchholz 6.5), p4 (2, Sonneborn-Berger 1.25), p2 (2, 0.5), p3 (0.5), p5 (0)
export const GOLDEN_PLAYERS = ['p1', 'p2', 'p3', 'p4', 'p5', 'p6'] as const;
export const GOLDEN_GAMES: readonly SeedGame[] = [
  { round: 1, white: 'p1', black: 'p2', result: 'WHITE_WINS' },
  { round: 1, white: 'p3', black: 'p4', result: 'DRAW' },
  { round: 1, white: 'p5', black: 'p6', result: 'BLACK_WINS' },
  { round: 2, white: 'p1', black: 'p6', result: 'DRAW' },
  { round: 2, white: 'p2', black: 'p3', result: 'WHITE_WINS' },
  { round: 2, white: 'p4', black: 'p5', result: 'WHITE_WINS' },
  { round: 3, white: 'p1', black: 'p4', result: 'DRAW' },
  { round: 3, white: 'p2', black: 'p5', result: 'WHITE_WINS' },
  { round: 3, white: 'p3', black: 'p6', result: 'BLACK_WINS' },
];
export const GOLDEN_ORDER = ['p6', 'p1', 'p4', 'p2', 'p3', 'p5'] as const;
