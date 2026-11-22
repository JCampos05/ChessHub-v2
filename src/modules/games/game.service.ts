import { gameSnapshot } from '../../domain/audit/snapshots.js';
import { runTracked, type Tracker } from '../../lib/unit-of-work.js';
import { badRequest, conflict, notFound, referenceNotFound } from '../../shared/errors.js';
import { paginate } from '../../shared/pagination.js';
import { isForeignKeyViolation, isUniqueViolation } from '../../shared/prisma-errors.js';
import { roundRepository } from '../rounds/round.repository.js';
import { requireTournamentAccess } from '../tournaments/tournament.access.js';
import type { Tx } from '../tournaments/tournament-lock.js';
import { toGameDto, type GameDto } from './game.dto.js';
import { gameRepository } from './game.repository.js';
import type { CreateGameInput, ListGamesQuery, UpdateGameInput } from './game.schemas.js';

const invalid = (field: string, message: string) =>
  badRequest('Los datos enviados no son válidos', [{ field, message }]);

const roundClosed = () => conflict('ROUND_NOT_EDITABLE', 'La ronda ya terminó y sus partidas no admiten cambios');

// La ronda debe existir, estar activa y no haber terminado
async function requireRoundOpen(tx: Tx, tournamentId: string, roundNumber: number) {
  const round = await roundRepository.findByNumber(tournamentId, roundNumber, tx);
  if (!round?.isActive) throw referenceNotFound('roundNumber', 'La ronda no existe o está inactiva');
  if (round.status === 'FINISHED') throw roundClosed();
}

async function requirePlayers(tx: Tx, whitePlayerId: string, blackPlayerId: string) {
  const found = new Map((await gameRepository.findPlayers([whitePlayerId, blackPlayerId], tx)).map((p) => [p.id, p.status]));
  const usable = (id: string) => found.has(id) && found.get(id) !== 'INACTIVE';
  if (!usable(whitePlayerId)) throw referenceNotFound('whitePlayerId', 'El jugador de blancas no existe o está inactivo');
  if (!usable(blackPlayerId)) throw referenceNotFound('blackPlayerId', 'El jugador de negras no existe o está inactivo');
}

// Si la partida viene de un emparejamiento, debe ser de la misma ronda y con los mismos jugadores
async function requireMatchingPairing(tx: Tx, input: CreateGameInput) {
  if (!input.pairingId) return;
  const pairing = await gameRepository.findPairing(input.pairingId, tx);
  if (!pairing?.isActive) throw referenceNotFound('pairingId', 'El emparejamiento no existe o está inactivo');
  if (pairing.tournamentId !== input.tournamentId || pairing.roundNumber !== input.roundNumber) {
    throw invalid('pairingId', 'El emparejamiento pertenece a otra ronda');
  }
  if (pairing.whitePlayerId !== input.whitePlayerId || pairing.blackPlayerId !== input.blackPlayerId) {
    throw invalid('pairingId', 'Los jugadores no coinciden con los del emparejamiento');
  }
}

const emitStructure = (emit: Tracker['emit'], tournamentId: string, gameId: string, action: string) =>
  emit({
    type: 'tournament.structure_changed',
    aggregateId: tournamentId,
    data: { tournamentId, entityType: 'game', entityId: gameId, action },
  });

async function requireGame(id: string) {
  const game = await gameRepository.findById(id);
  if (!game) throw notFound('La partida no existe');
  return game;
}

export const gameService = {
  async list(query: ListGamesQuery) {
    const { rows, total } = await gameRepository.list(query);
    return paginate(rows.map(toGameDto), query.page, query.limit, total);
  },

  async getById(id: string): Promise<GameDto> {
    return toGameDto(await requireGame(id));
  },

  async create(input: CreateGameInput, userId: string): Promise<GameDto> {
    await requireTournamentAccess(userId, input.tournamentId, 'game:manage');
    if (input.whitePlayerId === input.blackPlayerId) {
      throw invalid('blackPlayerId', 'Un jugador no puede enfrentarse a sí mismo');
    }
    try {
      return await runTracked({ lockTournamentId: input.tournamentId, actorId: userId }, async ({ tx, audit, emit }) => {
        await requireRoundOpen(tx, input.tournamentId, input.roundNumber);
        await requirePlayers(tx, input.whitePlayerId, input.blackPlayerId);
        await requireMatchingPairing(tx, input);

        const game = await gameRepository.create(input, tx);
        await audit({ action: 'CREATE', entityType: 'game', entityId: game.id, after: gameSnapshot(game) });
        await emitStructure(emit, game.tournamentId, game.id, 'CREATE');
        return toGameDto(game);
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw conflict('GAME_DUPLICATE', 'El emparejamiento ya tiene una partida registrada');
      }
      if (isForeignKeyViolation(error)) throw referenceNotFound('pairingId', 'Alguna de las referencias no existe');
      throw error;
    }
  },

  async update(id: string, input: UpdateGameInput): Promise<GameDto> {
    const located = await requireGame(id);

    return runTracked({ lockTournamentId: located.tournamentId }, async ({ tx, audit, emit }) => {
      const current = await gameRepository.findById(id, tx);
      if (!current) throw notFound('La partida no existe');
      await requireRoundOpen(tx, current.tournamentId, current.roundNumber);

      const saved = await gameRepository.update(id, input, tx);
      await audit({
        action: 'UPDATE',
        entityType: 'game',
        entityId: id,
        before: gameSnapshot(current),
        after: gameSnapshot(saved),
      });
      await emitStructure(emit, saved.tournamentId, id, 'UPDATE');
      return toGameDto(saved);
    });
  },

  async deactivate(id: string): Promise<GameDto> {
    const located = await requireGame(id);
    if (!located.isActive) return toGameDto(located);

    return runTracked({ lockTournamentId: located.tournamentId }, async ({ tx, audit, emit }) => {
      const current = await gameRepository.findById(id, tx);
      if (!current) throw notFound('La partida no existe');
      // La baja repetida no cambia nada y no deja otra fila
      if (!current.isActive) return toGameDto(current);
      if (current.result !== 'PENDING') {
        throw conflict('GAME_HAS_RESULT', 'La partida ya tiene resultado y no se puede dar de baja');
      }

      const saved = await gameRepository.update(id, { isActive: false }, tx);
      await audit({
        action: 'DELETE_LOGICAL',
        entityType: 'game',
        entityId: id,
        before: gameSnapshot(current),
        after: gameSnapshot(saved),
      });
      await emitStructure(emit, saved.tournamentId, id, 'DELETE_LOGICAL');
      return toGameDto(saved);
    });
  },
};
