import { prisma } from '../../lib/prisma.js';

export const healthRepository = {
  // Lectura mínima por la API de Prisma: si la base responde, el servicio puede atender peticiones
  async ping(): Promise<void> {
    await prisma.tournament.findFirst({ select: { id: true } });
  },
};
