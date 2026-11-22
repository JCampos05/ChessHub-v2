import { roundSnapshot } from '../../domain/audit/snapshots.js';
import { runTracked, type Tracker } from '../../lib/unit-of-work.js';
import { badRequest, conflict, notFound, referenceNotFound } from '../../shared/errors.js';
import { paginate } from '../../shared/pagination.js';
import { isForeignKeyViolation, isUniqueViolation } from '../../shared/prisma-errors.js';
import { requireTournamentAccess } from '../tournaments/tournament.access.js';
import { toRoundDto, type RoundDto } from './round.dto.js';
import { roundRepository } from './round.repository.js';
import type { CreateRoundInput, ListRoundsQuery, UpdateRoundInput } from './round.schemas.js';

const duplicated = () =>
  conflict('ROUND_DUPLICATE', 'El torneo ya tiene una ronda con ese número (puede estar inactiva)');

const notEditable = () =>
  conflict('ROUND_NOT_EDITABLE', 'La ronda ya se inició o terminó y no admite cambios');

const emitStructure = (emit: Tracker['emit'], tournamentId: string, roundId: string, action: string) =>
  emit({
    type: 'tournament.structure_changed',
    aggregateId: tournamentId,
    data: { tournamentId, entityType: 'round', entityId: roundId, action },
  });

async function requireRound(id: string) {
  const round = await roundRepository.findById(id);
  if (!round) throw notFound('La ronda no existe');
  return round;
}

export const roundService = {
  async list(query: ListRoundsQuery) {
    const { rows, total } = await roundRepository.list(query);
    return paginate(rows.map(toRoundDto), query.page, query.limit, total);
  },

  async getById(id: string): Promise<RoundDto> {
    return toRoundDto(await requireRound(id));
  },

  async create(input: CreateRoundInput, userId: string): Promise<RoundDto> {
    const tournament = await requireTournamentAccess(userId, input.tournamentId, 'round:manage');

    if (tournament.roundsPlanned !== null && input.number > tournament.roundsPlanned) {
      throw badRequest('Los datos enviados no son válidos', [
        { field: 'number', message: `El torneo tiene planeadas ${tournament.roundsPlanned} rondas` },
      ]);
    }
    try {
      return toRoundDto(
        await runTracked({ lockTournamentId: input.tournamentId, actorId: userId }, async ({ tx, audit, emit }) => {
          if (await roundRepository.findByNumber(input.tournamentId, input.number, tx)) throw duplicated();

          const round = await roundRepository.create(input, tx);
          await audit({ action: 'CREATE', entityType: 'round', entityId: round.id, after: roundSnapshot(round) });
          await emit({
            type: 'round.generated',
            aggregateId: round.id,
            data: {
              tournamentId: round.tournamentId,
              roundId: round.id,
              roundNumber: round.number,
              pairingCount: 0,
              closedPreviousRound: false,
              origin: 'MANUAL',
            },
          });
          await emitStructure(emit, round.tournamentId, round.id, 'CREATE');
          return round;
        }),
      );
    } catch (error) {
      if (isUniqueViolation(error)) throw duplicated();
      if (isForeignKeyViolation(error)) throw referenceNotFound('tournamentId', 'El torneo no existe');
      throw error;
    }
  },

  async update(id: string, input: UpdateRoundInput): Promise<RoundDto> {
    const located = await requireRound(id);

    try {
      return toRoundDto(
        await runTracked({ lockTournamentId: located.tournamentId }, async ({ tx, audit, emit }) => {
          // Con el torneo bloqueado se vuelve a leer: la ronda pudo iniciar mientras se esperaba el candado
          const current = await roundRepository.findById(id, tx);
          if (!current) throw notFound('La ronda no existe');
          if (current.status !== 'PENDING') throw notEditable();

          if (input.number !== undefined && input.number !== current.number) {
            if (await roundRepository.findByNumber(current.tournamentId, input.number, tx)) throw duplicated();
          }
          const saved = await roundRepository.update(id, input, tx);
          await audit({
            action: 'UPDATE',
            entityType: 'round',
            entityId: id,
            before: roundSnapshot(current),
            after: roundSnapshot(saved),
          });
          await emitStructure(emit, saved.tournamentId, id, 'UPDATE');
          return saved;
        }),
      );
    } catch (error) {
      if (isUniqueViolation(error)) throw duplicated();
      throw error;
    }
  },

  async deactivate(id: string): Promise<RoundDto> {
    const located = await requireRound(id);
    if (!located.isActive) return toRoundDto(located);

    return toRoundDto(
      await runTracked({ lockTournamentId: located.tournamentId }, async ({ tx, audit, emit }) => {
        const current = await roundRepository.findById(id, tx);
        if (!current) throw notFound('La ronda no existe');
        // La baja repetida no cambia nada y no deja otra fila
        if (!current.isActive) return current;
        if (current.status !== 'PENDING') throw notEditable();

        const saved = await roundRepository.update(id, { isActive: false }, tx);
        await audit({
          action: 'DELETE_LOGICAL',
          entityType: 'round',
          entityId: id,
          before: roundSnapshot(current),
          after: roundSnapshot(saved),
        });
        await emitStructure(emit, saved.tournamentId, id, 'DELETE_LOGICAL');
        return saved;
      }),
    );
  },
};
