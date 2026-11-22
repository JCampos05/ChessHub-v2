import type { Prisma } from '../../generated/prisma/client.js';
import { prisma } from '../../lib/prisma.js';
import { toDateOnly } from '../../shared/dates.js';
import { toSkipTake } from '../../shared/pagination.js';
import type { ListTournamentsQuery } from './tournament.schemas.js';
import type { Tx } from './tournament-lock.js';

export const tournamentRepository = {
  create(data: Prisma.TournamentUncheckedCreateInput, db: Tx = prisma) {
    return db.tournament.create({ data });
  },

  findById(id: string, db: Tx = prisma) {
    return db.tournament.findUnique({ where: { id } });
  },

  update(id: string, data: Prisma.TournamentUncheckedUpdateInput, db: Tx = prisma) {
    return db.tournament.update({ where: { id }, data });
  },

  async list(query: ListTournamentsQuery) {
    const startDate: Prisma.DateTimeFilter = {
      ...(query.desde ? { gte: toDateOnly(query.desde) } : {}),
      ...(query.hasta ? { lte: toDateOnly(query.hasta) } : {}),
    };
    // "Abiertas": en convocatoria y con inicio posterior a hoy (UTC)
    const today = toDateOnly(new Date().toISOString().slice(0, 10));
    const where: Prisma.TournamentWhereInput = {
      ...(query.includeInactive ? {} : { isActive: true }),
      ...(query.estado ? { status: { in: query.estado } } : {}),
      ...(query.abiertas ? { AND: [{ status: 'REGISTRATION_OPEN' }, { startDate: { gt: today } }] } : {}),
      ...(query.city ? { city: { equals: query.city, mode: 'insensitive' } } : {}),
      ...(query.categoryId ? { categories: { some: { categoryId: query.categoryId } } } : {}),
      ...(Object.keys(startDate).length > 0 ? { startDate } : {}),
      ...(query.q
        ? {
            OR: [
              { name: { contains: query.q, mode: 'insensitive' } },
              { venue: { contains: query.q, mode: 'insensitive' } },
              { city: { contains: query.q, mode: 'insensitive' } },
            ],
          }
        : {}),
    };
    const [rows, total] = await prisma.$transaction([
      prisma.tournament.findMany({
        where,
        orderBy: [{ [query.sortBy]: query.order }, { id: 'asc' }],
        ...toSkipTake(query.page, query.limit),
      }),
      prisma.tournament.count({ where }),
    ]);
    return { rows, total };
  },

  listCategories(tournamentId: string) {
    return prisma.category.findMany({
      where: { tournaments: { some: { tournamentId } } },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });
  },

  async linkedCategoryIds(tournamentId: string, db: Tx = prisma): Promise<string[]> {
    const links = await db.tournamentCategory.findMany({ where: { tournamentId }, select: { categoryId: true } });
    return links.map((link) => link.categoryId);
  },

  createLink(tournamentId: string, categoryId: string, db: Tx = prisma) {
    return db.tournamentCategory.create({ data: { tournamentId, categoryId } });
  },

  // Devuelve cuántos vínculos se quitaron (0 si no existía)
  async deleteLink(tournamentId: string, categoryId: string, db: Tx = prisma): Promise<number> {
    const { count } = await db.tournamentCategory.deleteMany({ where: { tournamentId, categoryId } });
    return count;
  },
};
