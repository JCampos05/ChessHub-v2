import type { Tx } from '../tournaments/tournament-lock.js';

// Avance de una ronda: mesas y partidas sin resultado. Lo usan el cambio de estado del torneo y el registro de resultados
export const roundProgressRepository = {
  countPairings(tx: Tx, tournamentId: string, roundNumber: number) {
    return tx.pairing.count({ where: { tournamentId, roundNumber, isActive: true } });
  },

  // Mesas con negras: los descansos no tienen partida y no cuentan
  countPairingsWithBlack(tx: Tx, tournamentId: string, roundNumber: number) {
    return tx.pairing.count({ where: { tournamentId, roundNumber, isActive: true, blackPlayerId: { not: null } } });
  },

  // Mesas con negras cuya partida activa no tiene resultado o no existe
  countPendingGames(tx: Tx, tournamentId: string, roundNumber: number) {
    return tx.pairing.count({
      where: {
        tournamentId,
        roundNumber,
        isActive: true,
        blackPlayerId: { not: null },
        OR: [{ game: { is: null } }, { game: { isActive: false } }, { game: { result: 'PENDING' } }],
      },
    });
  },
};
