import { ageOn } from '../../domain/age/age.js';
import { registrationSnapshot } from '../../domain/audit/snapshots.js';
import { cache } from '../../lib/cache.js';
import { runTracked } from '../../lib/unit-of-work.js';
import { conflict, notFound, referenceNotFound } from '../../shared/errors.js';
import { fromDateOnly } from '../../shared/dates.js';
import { paginate } from '../../shared/pagination.js';
import { isUniqueViolation } from '../../shared/prisma-errors.js';
import { tournamentRepository } from '../tournaments/tournament.repository.js';
import { TOURNAMENT_CACHE_RESOURCE } from '../tournaments/tournament.service.js';
import { isFrozen } from '../tournaments/tournament-status.js';
import { toRegistrationDto, type RegistrationDto } from './registration.dto.js';
import { registrationRepository } from './registration.repository.js';
import type { CreateRegistrationInput, ListRegistrationsQuery } from './registration.schemas.js';

async function requireTournament(id: string) {
  const tournament = await tournamentRepository.findById(id);
  if (!tournament?.isActive) throw notFound('El torneo no existe');
  return tournament;
}

async function requireRegistration(tournamentId: string, id: string) {
  const registration = await registrationRepository.findInTournament(tournamentId, id);
  if (!registration) throw notFound('La inscripción no existe');
  return registration;
}

const closed = () => conflict('REGISTRATION_CLOSED', 'El torneo no admite inscripciones');
const full = () => conflict('CAPACITY_FULL', 'El torneo ya no tiene cupo disponible');
const alreadyRegistered = () => conflict('ALREADY_REGISTERED', 'El jugador ya está inscrito en este torneo');

export const registrationService = {
  async create(tournamentId: string, input: CreateRegistrationInput, userId: string): Promise<RegistrationDto> {
    const tournament = await requireTournament(tournamentId);
    if (tournament.status !== 'REGISTRATION_OPEN') throw closed();

    const link = await registrationRepository.findLink(tournamentId, input.categoryId);
    if (!link?.category.isActive) {
      throw referenceNotFound('categoryId', 'La categoría no existe o no está vinculada al torneo');
    }

    const player = await registrationRepository.findPlayer(input.playerId);
    if (!player || player.status === 'INACTIVE') {
      throw referenceNotFound('playerId', 'El jugador no existe o está inactivo');
    }

    // Edad cumplida a la fecha de inicio del torneo 
    const { minAge, maxAge } = link.category;
    if (minAge !== null || maxAge !== null) {
      if (!player.birthDate) {
        throw conflict('AGE_NOT_ELIGIBLE', 'La categoría tiene límite de edad y el jugador no tiene fecha de nacimiento');
      }
      const age = ageOn(fromDateOnly(player.birthDate), fromDateOnly(tournament.startDate));
      if ((minAge !== null && age < minAge) || (maxAge !== null && age > maxAge)) {
        throw conflict('AGE_NOT_ELIGIBLE', 'La edad del jugador no corresponde a la categoría');
      }
    }

    try {
      // Cupo, folio, inscripción, bitácora y evento se confirman juntos; un rechazo no escribe nada
      const result = await runTracked({ actorId: userId }, async ({ tx, audit, emit }) => {
        const reserved = await registrationRepository.reserveAndCreate(tx, {
          tournamentId,
          categoryId: input.categoryId,
          playerId: input.playerId,
          createdById: userId,
        });
        if (!reserved.ok) return reserved;

        const { registration } = reserved;
        await audit({
          action: 'CREATE',
          entityType: 'registration',
          entityId: registration.id,
          after: registrationSnapshot(registration),
        });
        await emit({
          type: 'registration.created',
          aggregateId: registration.id,
          data: {
            tournamentId,
            registrationId: registration.id,
            playerId: registration.playerId,
            categoryId: registration.categoryId,
            folio: registration.folio,
          },
        });
        return reserved;
      });
      if (!result.ok) throw result.reason === 'FULL' ? full() : closed();
      await cache.bump(TOURNAMENT_CACHE_RESOURCE);
      return toRegistrationDto(result.registration);
    } catch (error) {
      // El índice único parcial gana si dos peticiones inscriben al mismo jugador a la vez; la transacción ya se revirtió
      if (isUniqueViolation(error)) throw alreadyRegistered();
      throw error;
    }
  },

  async list(tournamentId: string, query: ListRegistrationsQuery) {
    await requireTournament(tournamentId);
    const { rows, total } = await registrationRepository.list(tournamentId, query);
    return paginate(rows.map(toRegistrationDto), query.page, query.limit, total);
  },

  async cancel(tournamentId: string, id: string, userId: string): Promise<RegistrationDto> {
    const tournament = await requireTournament(tournamentId);
    if (isFrozen(tournament.status)) {
      throw conflict('TOURNAMENT_NOT_EDITABLE', 'El torneo ya terminó o fue cancelado y no admite cambios');
    }
    await requireRegistration(tournamentId, id);

    // Cancelar de nuevo no libera otro cupo: la operación es idempotente y no deja bitácora ni evento
    const { row, changed } = await runTracked({ actorId: userId }, async ({ tx, audit, emit }) => {
      const before = await registrationRepository.findInTournament(tournamentId, id, tx);
      if (!before) throw notFound('La inscripción no existe');
      if (!(await registrationRepository.cancel(tx, tournamentId, id, userId))) return { row: before, changed: false };

      const after = await registrationRepository.findInTournament(tournamentId, id, tx);
      if (!after) throw notFound('La inscripción no existe');
      await audit({
        action: 'STATE_CHANGE',
        entityType: 'registration',
        entityId: id,
        before: registrationSnapshot(before),
        after: registrationSnapshot(after),
      });
      await emit({
        type: 'registration.cancelled',
        aggregateId: id,
        data: { tournamentId, registrationId: id, playerId: after.playerId },
      });
      return { row: after, changed: true };
    });
    if (changed) await cache.bump(TOURNAMENT_CACHE_RESOURCE);
    return toRegistrationDto(row);
  },

  async confirmPayment(tournamentId: string, id: string, userId: string): Promise<RegistrationDto> {
    await requireTournament(tournamentId);
    const current = await requireRegistration(tournamentId, id);
    if (current.status === 'CANCELLED') {
      throw conflict('REGISTRATION_CANCELLED', 'La inscripción está cancelada y no admite pagos');
    }

    return runTracked({ actorId: userId }, async ({ tx, audit, emit }) => {
      const before = await registrationRepository.findInTournament(tournamentId, id, tx);
      if (!before) throw notFound('La inscripción no existe');
      if (!(await registrationRepository.confirmPayment(tx, tournamentId, id, userId))) {
        throw conflict('PAYMENT_ALREADY_CONFIRMED', 'El pago de esta inscripción ya fue confirmado');
      }

      const after = await registrationRepository.findInTournament(tournamentId, id, tx);
      if (!after) throw notFound('La inscripción no existe');
      await audit({
        action: 'UPDATE',
        entityType: 'registration',
        entityId: id,
        before: registrationSnapshot(before),
        after: registrationSnapshot(after),
      });
      await emit({
        type: 'tournament.structure_changed',
        aggregateId: tournamentId,
        data: { tournamentId, entityType: 'registration', entityId: id, action: 'PAYMENT_CONFIRMED' },
      });
      return toRegistrationDto(after);
    });
  },
};
