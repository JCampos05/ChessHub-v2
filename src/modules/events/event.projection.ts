import { prisma } from '../../lib/prisma.js';
import { isUniqueViolation } from '../../shared/prisma-errors.js';
import { summaryRepository } from '../summaries/summary.repository.js';

const TX_OPTIONS = { maxWait: 15_000, timeout: 30_000 } as const;
// Dos recálculos que crean la fila a la vez pueden chocar una vez; el segundo intento ya la encuentra
const MAX_ATTEMPTS = 3;

export interface LastEvent {
  id: string;
  occurredAt: Date;
}

// Recalcula el resumen del torneo desde las tablas de origen (ADR-020). Devuelve null si el torneo no existe o está
// dado de baja. Es idempotente y no depende del orden de los eventos: un evento atrasado solo vuelve a contar
export async function recomputeSummary(tournamentId: string, lastEvent?: LastEvent) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await prisma.$transaction(async (tx) => {
        const tournament = await summaryRepository.findTournament(tournamentId, tx);
        if (!tournament?.isActive) return null;

        const current = await summaryRepository.lock(tx, tournamentId);
        const counts = await summaryRepository.counts(tx, tournamentId);
        // El último evento visto solo avanza: uno atrasado no retrocede la marca
        const mark =
          lastEvent !== undefined && (current.lastEventAt === null || lastEvent.occurredAt >= current.lastEventAt)
            ? { lastEventId: lastEvent.id, lastEventAt: lastEvent.occurredAt }
            : {};
        return summaryRepository.save(tx, tournamentId, { ...counts, ...mark });
      }, TX_OPTIONS);
    } catch (error) {
      if (!isUniqueViolation(error) || attempt >= MAX_ATTEMPTS) throw error;
    }
  }
}
