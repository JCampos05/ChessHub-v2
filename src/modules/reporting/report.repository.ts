import type { RatingRecord } from '../../domain/ratings/resolve.js';
import type { ReportPlayer } from '../../domain/reports/types.js';
import type { PlayedPairing } from '../../domain/swiss/scores.js';
import type { Standing } from '../../domain/tiebreaks/standings.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { toSkipTake } from '../../shared/pagination.js';
import type { Tx } from '../tournaments/tournament-lock.js';

export type { Tx };

// Fila de la copia final: lo mismo que una posición calculada
export type FrozenStanding = Standing;

// Lo que se muestra de un jugador en un reporte
export interface PlayerProfile {
  id: string;
  fullName: string;
  clubCode: string | null;
  federation: string;
  legacyRating: number | null;
  ratings: RatingRecord[];
}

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

  // Clasificación congelada al finalizar el torneo, por posición. Vacía si el torneo no se ha finalizado
  async loadFinalStandings(db: Tx, tournamentId: string): Promise<FrozenStanding[]> {
    const rows = await db.finalStanding.findMany({
      where: { tournamentId },
      select: { playerId: true, position: true, points: true, tiebreaks: true },
      orderBy: [{ position: 'asc' }, { playerId: 'asc' }],
    });
    return rows.map((row) => ({
      playerId: row.playerId,
      position: row.position,
      points: row.points.toNumber(),
      tiebreaks: (row.tiebreaks ?? {}) as Standing['tiebreaks'],
    }));
  },

  // Categoría de cada jugador en el torneo; con dos inscripciones cuenta la activa
  async loadCategoryByPlayer(db: Tx, tournamentId: string): Promise<Map<string, string>> {
    const registrations = await db.registration.findMany({
      where: { tournamentId },
      select: { playerId: true, categoryId: true },
      orderBy: [{ status: 'asc' }, { folio: 'asc' }],
    });
    const categories = new Map<string, string>();
    for (const registration of registrations) {
      if (!categories.has(registration.playerId)) categories.set(registration.playerId, registration.categoryId);
    }
    return categories;
  },

  // Datos públicos de los jugadores y sus ratings. Lista blanca: sin teléfono, correo, nacimiento ni identificaciones
  async loadPlayerProfiles(db: Tx, playerIds: readonly string[]): Promise<PlayerProfile[]> {
    if (playerIds.length === 0) return [];
    const players = await db.player.findMany({
      where: { id: { in: [...playerIds] } },
      select: {
        id: true,
        fullName: true,
        clubCode: true,
        federation: true,
        ratingElo: true,
        ratings: { select: { system: true, pace: true, stateCode: true, value: true, validFrom: true } },
      },
    });
    return players.map((player) => ({
      id: player.id,
      fullName: player.fullName,
      clubCode: player.clubCode,
      federation: player.federation,
      legacyRating: player.ratingElo === null ? null : player.ratingElo.toNumber(),
      ratings: player.ratings.map((rating) => ({
        system: rating.system,
        pace: rating.pace,
        stateCode: rating.stateCode,
        value: rating.value.toNumber(),
        validFrom: rating.validFrom,
      })),
    }));
  },

  // Torneos activos que cumplen la condición, del más reciente al más antiguo, con un orden estable
  async listTournaments(db: Tx, where: Prisma.TournamentWhereInput, page: number, limit: number) {
    const [rows, total] = await Promise.all([
      db.tournament.findMany({
        where,
        select: {
          id: true,
          name: true,
          city: true,
          startDate: true,
          endDate: true,
          status: true,
          ratingSystem: true,
          ratingPace: true,
          ratingStateCode: true,
        },
        orderBy: [{ startDate: 'desc' }, { id: 'asc' }],
        ...toSkipTake(page, limit),
      }),
      db.tournament.count({ where }),
    ]);
    return { rows, total };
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
