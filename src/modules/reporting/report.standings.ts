import { rankStandings } from '../../domain/tiebreaks/standings.js';
import type { Tx } from '../tournaments/tournament-lock.js';
import { reportRepository } from './report.repository.js';

export const reportStandings = {
  // Congela la clasificación del torneo con los desempates por omisión y devuelve cuántos jugadores guardó.
  // Corre dentro de la transacción del cambio de estado: si falla, el cambio completo se revierte
  async freeze(tx: Tx, tournamentId: string): Promise<number> {
    const { players, history } = await reportRepository.loadStandingsInput(tx, tournamentId);
    const rows = rankStandings(players, history);
    if (rows.length === 0) return 0;
    return reportRepository.insertFinalStandings(tx, tournamentId, rows);
  },
};
