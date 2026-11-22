import type { Prisma } from '../../generated/prisma/client.js';
import { prisma } from '../../lib/prisma.js';
import { toSkipTake } from '../../shared/pagination.js';
import type { Tx } from '../tournaments/tournament-lock.js';
import type { ListGamesQuery } from './game.schemas.js';

export const gameRepository = {
  // Las escrituras y las lecturas previas aceptan la transacción de la operación
  create(data: Prisma.GameUncheckedCreateInput, db: Tx = prisma) {
    return db.game.create({ data });
  },

  findById(id: string, db: Tx = prisma) {
    return db.game.findUnique({ where: { id } });
  },

  update(id: string, data: Prisma.GameUncheckedUpdateInput, db: Tx = prisma) {
    return db.game.update({ where: { id }, data });
  },

  findPairing(id: string, db: Tx = prisma) {
    return db.pairing.findUnique({ where: { id } });
  },

  findPlayers(ids: string[], db: Tx = prisma) {
    return db.player.findMany({ where: { id: { in: ids } }, select: { id: true, status: true } });
  },

  async list(query: ListGamesQuery) {
    const where: Prisma.GameWhereInput = {
      ...(query.includeInactive ? {} : { isActive: true }),
      ...(query.tournamentId ? { tournamentId: query.tournamentId } : {}),
      ...(query.roundNumber ? { roundNumber: query.roundNumber } : {}),
      ...(query.result ? { result: query.result } : {}),
      ...(query.playerId ? { OR: [{ whitePlayerId: query.playerId }, { blackPlayerId: query.playerId }] } : {}),
    };
    const [rows, total] = await prisma.$transaction([
      prisma.game.findMany({
        where,
        orderBy: [{ [query.sortBy]: query.order }, { id: 'asc' }],
        ...toSkipTake(query.page, query.limit),
      }),
      prisma.game.count({ where }),
    ]);
    return { rows, total };
  },
};
