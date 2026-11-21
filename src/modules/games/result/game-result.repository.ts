import type { Prisma } from '../../../generated/prisma/client.js';
import type { FinalResult } from '../../../domain/results/result.js';
import { prisma } from '../../../lib/prisma.js';
import type { Tx } from '../../../lib/unit-of-work.js';
import { toSkipTake } from '../../../shared/pagination.js';

// Estados del torneo en los que ya no se registran resultados
export const FROZEN_STATUSES = ['FINISHED', 'CANCELLED'] as const;

export const gameResultRepository = {
  // Lectura sin transacción: solo para saber a qué torneo pertenece la partida antes de bloquearlo
  findGame(id: string) {
    return prisma.game.findUnique({ where: { id } });
  },

  findGameIn(tx: Tx, id: string) {
    return tx.game.findUnique({ where: { id } });
  },

  findRoundIn(tx: Tx, tournamentId: string, number: number) {
    return tx.round.findUnique({ where: { tournamentId_number: { tournamentId, number } } });
  },

  findTournamentIn(tx: Tx, id: string) {
    return tx.tournament.findUnique({ where: { id }, select: { id: true, status: true, isActive: true } });
  },

  // Escritura condicionada por versión: devuelve cuántas filas cambió (0 si otra captura se adelantó)
  async applyResult(tx: Tx, data: { id: string; version: number; result: FinalResult; playedAt: Date }) {
    const { count } = await tx.game.updateMany({
      where: { id: data.id, version: data.version },
      data: { result: data.result, version: { increment: 1 }, playedAt: data.playedAt },
    });
    return count;
  },

  createHistory(tx: Tx, data: Prisma.GameResultHistoryUncheckedCreateInput) {
    return tx.gameResultHistory.create({ data });
  },

  finishRound(tx: Tx, roundId: string) {
    return tx.round.update({ where: { id: roundId }, data: { status: 'FINISHED', finishedAt: new Date() } });
  },

  async listHistory(gameId: string, page: number, limit: number) {
    const where = { gameId };
    const [rows, total] = await prisma.$transaction([
      prisma.gameResultHistory.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        ...toSkipTake(page, limit),
      }),
      prisma.gameResultHistory.count({ where }),
    ]);
    return { rows, total };
  },

  async listPending(where: Prisma.GameWhereInput, page: number, limit: number) {
    const [rows, total] = await prisma.$transaction([
      prisma.game.findMany({
        where,
        orderBy: [{ tournamentId: 'asc' }, { roundNumber: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
        ...toSkipTake(page, limit),
      }),
      prisma.game.count({ where }),
    ]);
    return { rows, total };
  },
};
