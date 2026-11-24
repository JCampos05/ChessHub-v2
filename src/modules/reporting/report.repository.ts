import type { ReportPlayer } from '../../domain/reports/types.js';
import type { PlayedPairing } from '../../domain/swiss/scores.js';
import type { Standing } from '../../domain/tiebreaks/standings.js';
import type { Tx } from '../tournaments/tournament-lock.js';

export type { Tx };

// Datos de entrada de la clasificación de un torneo: quiénes juegan y qué se jugó
export interface StandingsInput {
  players: ReportPlayer[];
  history: PlayedPairing[];
}

export const reportRepository = {
  // Jugadores con inscripción activa más los que tienen mesa aunque su inscripción se cancelara después (conservan
  // sus partidas). Un jugador con dos inscripciones cuenta con la activa. Las mesas y rondas inactivas no cuentan.
  // Un jugador con mesas pero sin ninguna inscripción no tiene folio y no se clasifica
  async loadStandingsInput(db: Tx, tournamentId: string): Promise<StandingsInput> {
    const pairings = await db.pairing.findMany({
      where: { tournamentId, isActive: true, round: { isActive: true } },
      select: {
        roundNumber: true,
        whitePlayerId: true,
        blackPlayerId: true,
        game: { select: { result: true, isActive: true } },
      },
      orderBy: [{ roundNumber: 'asc' }, { board: 'asc' }],
    });

    const playing = new Set(pairings.flatMap((p) => (p.blackPlayerId === null ? [p.whitePlayerId] : [p.whitePlayerId, p.blackPlayerId])));
    const registrations = await db.registration.findMany({
      where: { tournamentId, OR: [{ status: 'ACTIVE' }, { playerId: { in: [...playing] } }] },
      select: { playerId: true, folio: true, categoryId: true },
      // La activa antes que la cancelada de un mismo jugador
      orderBy: [{ status: 'asc' }, { folio: 'asc' }],
    });

    const players = new Map<string, ReportPlayer>();
    for (const registration of registrations) {
      if (players.has(registration.playerId)) continue;
      players.set(registration.playerId, {
        id: registration.playerId,
        folio: registration.folio,
        categoryId: registration.categoryId,
      });
    }

    const history: PlayedPairing[] = pairings.map((pairing) => ({
      roundNumber: pairing.roundNumber,
      whiteId: pairing.whitePlayerId,
      blackId: pairing.blackPlayerId,
      // Sin negras es un descanso; una mesa sin partida activa cuenta como pendiente
      result: pairing.blackPlayerId === null ? 'PENDING' : pairing.game?.isActive ? pairing.game.result : 'PENDING',
    }));

    return { players: [...players.values()], history };
  },

  // Copia final de la clasificación de un torneo finalizado; la tabla es de solo inserción
  async insertFinalStandings(tx: Tx, tournamentId: string, rows: readonly Standing[]): Promise<number> {
    const { count } = await tx.finalStanding.createMany({
      data: rows.map((row) => ({
        tournamentId,
        playerId: row.playerId,
        position: row.position,
        points: row.points,
        tiebreaks: { ...row.tiebreaks },
      })),
    });
    return count;
  },
};
