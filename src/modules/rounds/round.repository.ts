import type { Prisma } from '../../generated/prisma/client.js';
import { prisma } from '../../lib/prisma.js';
import { toSkipTake } from '../../shared/pagination.js';
import type { Tx } from '../tournaments/tournament-lock.js';
import type { ListRoundsQuery } from './round.schemas.js';

export const roundRepository = {
  // Las escrituras y las lecturas previas aceptan la transacción de la operación
  create(data: Prisma.RoundUncheckedCreateInput, db: Tx = prisma) {
    return db.round.create({ data });
  },

  findById(id: string, db: Tx = prisma) {
    return db.round.findUnique({ where: { id } });
  },

  findByNumber(tournamentId: string, number: number, db: Tx = prisma) {
    return db.round.findUnique({ where: { tournamentId_number: { tournamentId, number } } });
  },

  update(id: string, data: Prisma.RoundUncheckedUpdateInput, db: Tx = prisma) {
    return db.round.update({ where: { id }, data });
  },

  async list(query: ListRoundsQuery) {
    const where: Prisma.RoundWhereInput = {
      ...(query.includeInactive ? {} : { isActive: true }),
      ...(query.tournamentId ? { tournamentId: query.tournamentId } : {}),
      ...(query.status ? { status: query.status } : {}),
    };
    const [rows, total] = await prisma.$transaction([
      prisma.round.findMany({
        where,
        orderBy: [{ [query.sortBy]: query.order }, { id: 'asc' }],
        ...toSkipTake(query.page, query.limit),
      }),
      prisma.round.count({ where }),
    ]);
    return { rows, total };
  },
};
