import { prisma } from '../../lib/prisma.js';
import type { Tx } from '../tournaments/tournament-lock.js';

export interface SummaryCounts {
  registrationsActive: number;
  roundsGenerated: number;
  roundsFinished: number;
  gamesPlayed: number;
  gamesPending: number;
}

// Acceso a la proyección de resumen por torneo y a los conteos de las tablas de origen
export const summaryRepository = {
  find(tournamentId: string, db: Tx = prisma) {
    return db.tournamentSummary.findUnique({ where: { tournamentId } });
  },

  findTournament(tournamentId: string, db: Tx = prisma) {
    return db.tournament.findUnique({ where: { id: tournamentId }, select: { id: true, isActive: true } });
  },

  // Crea la fila si falta y la escribe: el UPDATE toma el candado de la fila hasta el commit, así que dos
  // recálculos del mismo torneo se serializan y el segundo cuenta después de que el primero confirmó
  lock(tx: Tx, tournamentId: string) {
    return tx.tournamentSummary.upsert({
      where: { tournamentId },
      create: { tournamentId },
      update: { updatedAt: new Date() },
    });
  },

  // Conteos desde las tablas de estado: la proyección nunca suma ni resta incrementos
  async counts(tx: Tx, tournamentId: string): Promise<SummaryCounts> {
    const activeRound = { tournamentId, isActive: true } as const;
    const liveGames = { tournamentId, isActive: true, round: { isActive: true } } as const;
    const [registrationsActive, roundsGenerated, roundsFinished, gamesPending, gamesTotal] = await Promise.all([
      tx.registration.count({ where: { tournamentId, status: 'ACTIVE' } }),
      tx.round.count({ where: activeRound }),
      tx.round.count({ where: { ...activeRound, status: 'FINISHED' } }),
      tx.game.count({ where: { ...liveGames, result: 'PENDING' } }),
      tx.game.count({ where: liveGames }),
    ]);
    return { registrationsActive, roundsGenerated, roundsFinished, gamesPlayed: gamesTotal - gamesPending, gamesPending };
  },

  save(
    tx: Tx,
    tournamentId: string,
    data: SummaryCounts & { lastEventId?: string; lastEventAt?: Date },
  ) {
    return tx.tournamentSummary.update({ where: { tournamentId }, data });
  },
};
