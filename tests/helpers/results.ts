import type { Prisma } from '../../src/generated/prisma/client.js';
import { prisma } from './db.js';
import { makePlayer, makeRound, makeTournament } from './factories.js';

export interface RoundSetup {
  tables?: number;
  tournamentStatus?: 'REGISTRATION_OPEN' | 'IN_PROGRESS' | 'ROUND_IN_PROGRESS' | 'FINISHED' | 'CANCELLED';
  roundStatus?: 'PENDING' | 'IN_PROGRESS' | 'FINISHED';
  createdById?: string;
  tournament?: Partial<Prisma.TournamentUncheckedCreateInput>;
}

// Torneo con la ronda 1 armada y una partida pendiente por mesa; escribe con Prisma para no depender de las rutas
export async function setupRound(options: RoundSetup = {}) {
  const roundStatus = options.roundStatus ?? 'IN_PROGRESS';
  const tournament = await makeTournament({
    status: options.tournamentStatus ?? 'ROUND_IN_PROGRESS',
    ...(options.createdById === undefined ? {} : { createdById: options.createdById }),
    ...options.tournament,
  });
  const round = await makeRound(tournament.id, 1, {
    status: roundStatus,
    ...(roundStatus === 'PENDING' ? {} : { startedAt: new Date() }),
    ...(roundStatus === 'FINISHED' ? { finishedAt: new Date() } : {}),
  });

  const games = [];
  for (let board = 1; board <= (options.tables ?? 1); board += 1) {
    const [white, black] = [await makePlayer(), await makePlayer()];
    const pairing = await prisma.pairing.create({
      data: {
        tournamentId: tournament.id,
        roundNumber: 1,
        board,
        whitePlayerId: white.id,
        blackPlayerId: black.id,
        game: {
          create: { tournamentId: tournament.id, roundNumber: 1, whitePlayerId: white.id, blackPlayerId: black.id },
        },
      },
      include: { game: true },
    });
    games.push(pairing.game!);
  }
  return { tournament, round, games };
}
