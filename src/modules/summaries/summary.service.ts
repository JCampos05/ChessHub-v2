import { notFound } from '../../shared/errors.js';
import { recomputeSummary } from '../events/event.projection.js';
import { toSummaryDto, type SummaryDto } from './summary.dto.js';
import { summaryRepository } from './summary.repository.js';

export const summaryService = {
  // Lee la fila de la proyección; si aún no existe (torneo sin eventos procesados o fila borrada) la reconstruye al vuelo
  async getByTournament(tournamentId: string): Promise<SummaryDto> {
    const tournament = await summaryRepository.findTournament(tournamentId);
    if (!tournament?.isActive) throw notFound('El torneo no existe');

    const row = (await summaryRepository.find(tournamentId)) ?? (await recomputeSummary(tournamentId));
    if (!row) throw notFound('El torneo no existe');
    return toSummaryDto(row);
  },
};
