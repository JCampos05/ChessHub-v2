import { pairingSnapshot } from '../../domain/audit/snapshots.js';
import { runTracked, type Tracker } from '../../lib/unit-of-work.js';
import { badRequest, conflict, notFound, referenceNotFound } from '../../shared/errors.js';
import { paginate } from '../../shared/pagination.js';
import { isForeignKeyViolation, isUniqueViolation } from '../../shared/prisma-errors.js';
import { roundRepository } from '../rounds/round.repository.js';
import { requireTournamentAccess } from '../tournaments/tournament.access.js';
import type { Tx } from '../tournaments/tournament-lock.js';
import { toPairingDto, type PairingDto } from './pairing.dto.js';
import { pairingRepository, type PairingSlot, type SlotConflict } from './pairing.repository.js';
import type { CreatePairingInput, ListPairingsQuery, UpdatePairingInput } from './pairing.schemas.js';

const conflictError = (reason: SlotConflict) =>
  reason === 'BOARD_TAKEN'
    ? conflict('BOARD_TAKEN', 'Esa mesa ya está asignada en la ronda (puede estar inactiva)')
    : conflict('PLAYER_ALREADY_PAIRED', 'Uno de los jugadores ya tiene mesa en esta ronda');

const roundNotEditable = () =>
  conflict('ROUND_NOT_EDITABLE', 'La ronda ya se inició o terminó y sus emparejamientos no admiten cambios');

async function requireRoundOpen(tx: Tx, tournamentId: string, roundNumber: number) {
  const round = await roundRepository.findByNumber(tournamentId, roundNumber, tx);
  if (!round?.isActive) throw referenceNotFound('roundNumber', 'La ronda no existe o está inactiva');
  if (round.status !== 'PENDING') throw roundNotEditable();
}

// Los jugadores deben existir y no estar dados de baja
async function requirePlayers(tx: Tx, slot: PairingSlot) {
  const ids = slot.blackPlayerId ? [slot.whitePlayerId, slot.blackPlayerId] : [slot.whitePlayerId];
  const found = new Map((await pairingRepository.findPlayers(ids, tx)).map((p) => [p.id, p.status]));
  const usable = (id: string) => found.has(id) && found.get(id) !== 'INACTIVE';
  if (!usable(slot.whitePlayerId)) {
    throw referenceNotFound('whitePlayerId', 'El jugador de blancas no existe o está inactivo');
  }
  if (slot.blackPlayerId && !usable(slot.blackPlayerId)) {
    throw referenceNotFound('blackPlayerId', 'El jugador de negras no existe o está inactivo');
  }
}

function requireDistinctPlayers(slot: PairingSlot) {
  if (slot.blackPlayerId !== null && slot.blackPlayerId === slot.whitePlayerId) {
    throw badRequest('Los datos enviados no son válidos', [
      { field: 'blackPlayerId', message: 'Un jugador no puede enfrentarse a sí mismo' },
    ]);
  }
}

const emitStructure = (emit: Tracker['emit'], tournamentId: string, pairingId: string, action: string) =>
  emit({
    type: 'tournament.structure_changed',
    aggregateId: tournamentId,
    data: { tournamentId, entityType: 'pairing', entityId: pairingId, action },
  });

// Con el torneo bloqueado, la validación de la ronda, el cambio, la bitácora y el evento se confirman juntos
async function persist(
  slot: PairingSlot,
  excludeId: string | null,
  actorId: string | null,
  checks: (tx: Tx) => Promise<void>,
): Promise<PairingDto> {
  try {
    return await runTracked({ lockTournamentId: slot.tournamentId, actorId }, async ({ tx, audit, emit }) => {
      await checks(tx);
      const before = excludeId ? await pairingRepository.findById(excludeId, tx) : null;
      const result = await pairingRepository.writeInRound(tx, slot, excludeId);
      if (!result.ok) throw conflictError(result.conflict);

      await audit({
        action: excludeId ? 'UPDATE' : 'CREATE',
        entityType: 'pairing',
        entityId: result.pairing.id,
        ...(before ? { before: pairingSnapshot(before) } : {}),
        after: pairingSnapshot(result.pairing),
      });
      await emitStructure(emit, slot.tournamentId, result.pairing.id, excludeId ? 'UPDATE' : 'CREATE');
      return toPairingDto(result.pairing);
    });
  } catch (error) {
    // Red de seguridad: las restricciones únicas de la base ganan si dos escrituras compiten
    if (isUniqueViolation(error)) throw conflictError('BOARD_TAKEN');
    if (isForeignKeyViolation(error)) throw referenceNotFound('whitePlayerId', 'Alguna de las referencias no existe');
    throw error;
  }
}

async function requirePairing(id: string) {
  const pairing = await pairingRepository.findById(id);
  if (!pairing) throw notFound('El emparejamiento no existe');
  return pairing;
}

export const pairingService = {
  async list(query: ListPairingsQuery) {
    const { rows, total } = await pairingRepository.list(query);
    return paginate(rows.map(toPairingDto), query.page, query.limit, total);
  },

  async getById(id: string): Promise<PairingDto> {
    return toPairingDto(await requirePairing(id));
  },

  async create(input: CreatePairingInput, userId: string): Promise<PairingDto> {
    await requireTournamentAccess(userId, input.tournamentId, 'round:manage');
    requireDistinctPlayers(input);
    return persist(input, null, userId, async (tx) => {
      await requireRoundOpen(tx, input.tournamentId, input.roundNumber);
      await requirePlayers(tx, input);
    });
  },

  async update(id: string, input: UpdatePairingInput): Promise<PairingDto> {
    const located = await requirePairing(id);

    const slot: PairingSlot = {
      tournamentId: located.tournamentId,
      roundNumber: located.roundNumber,
      board: input.board ?? located.board,
      whitePlayerId: input.whitePlayerId ?? located.whitePlayerId,
      blackPlayerId: input.blackPlayerId === undefined ? located.blackPlayerId : input.blackPlayerId,
    };
    // Los campos omitidos conservan su valor; las comprobaciones de la ronda se repiten con el candado puesto
    return persist(slot, id, null, async (tx) => {
      await requireRoundOpen(tx, slot.tournamentId, slot.roundNumber);
      requireDistinctPlayers(slot);
      await requirePlayers(tx, slot);
    });
  },

  async deactivate(id: string): Promise<PairingDto> {
    const located = await requirePairing(id);
    if (!located.isActive) return toPairingDto(located);

    return runTracked({ lockTournamentId: located.tournamentId }, async ({ tx, audit, emit }) => {
      const current = await pairingRepository.findById(id, tx);
      if (!current) throw notFound('El emparejamiento no existe');
      // La baja repetida no cambia nada y no deja otra fila
      if (!current.isActive) return toPairingDto(current);
      await requireRoundOpen(tx, current.tournamentId, current.roundNumber);

      const saved = await pairingRepository.setActive(tx, id, false);
      await audit({
        action: 'DELETE_LOGICAL',
        entityType: 'pairing',
        entityId: id,
        before: pairingSnapshot(current),
        after: pairingSnapshot(saved),
      });
      await emitStructure(emit, saved.tournamentId, id, 'DELETE_LOGICAL');
      return toPairingDto(saved);
    });
  },
};
