import { categoryLinkSnapshot, tournamentSnapshot } from '../../domain/audit/snapshots.js';
import { cache } from '../../lib/cache.js';
import { runTracked } from '../../lib/unit-of-work.js';
import { badRequest, conflict, notFound, referenceNotFound } from '../../shared/errors.js';
import { fromDateOnly, toDateOnly } from '../../shared/dates.js';
import { paginate } from '../../shared/pagination.js';
import { isForeignKeyViolation } from '../../shared/prisma-errors.js';
import { toCategoryDto, type CategoryDto } from '../categories/category.dto.js';
import { categoryRepository } from '../categories/category.repository.js';
import { toTournamentDto, type TournamentDto } from './tournament.dto.js';
import { tournamentRepository } from './tournament.repository.js';
import {
  hasValidDateRange,
  type CreateTournamentInput,
  type ListTournamentsQuery,
  type UpdateTournamentInput,
} from './tournament.schemas.js';
import { isFrozen, isRunning } from './tournament-status.js';

const notEditable = () =>
  conflict('TOURNAMENT_NOT_EDITABLE', 'El torneo ya terminó o fue cancelado y no admite cambios');

const belowRegistered = () =>
  conflict('CAPACITY_BELOW_REGISTERED', 'El cupo no puede ser menor que el número de jugadores ya inscritos');

async function requireTournament(id: string) {
  const tournament = await tournamentRepository.findById(id);
  if (!tournament) throw notFound('El torneo no existe');
  return tournament;
}

// Recurso de caché: toda escritura que cambie un torneo o sus categorías vinculadas lo invalida 
export const TOURNAMENT_CACHE_RESOURCE = 'tournaments';

export const tournamentService = {
  list(query: ListTournamentsQuery) {
    return cache.getOrLoad(TOURNAMENT_CACHE_RESOURCE, { op: 'list', query }, async () => {
      const { rows, total } = await tournamentRepository.list(query);
      return paginate(rows.map(toTournamentDto), query.page, query.limit, total);
    });
  },

  getById(id: string): Promise<TournamentDto> {
    return cache.getOrLoad(TOURNAMENT_CACHE_RESOURCE, { op: 'get', id }, async () =>
      toTournamentDto(await requireTournament(id)),
    );
  },

  async create(input: CreateTournamentInput, createdById: string): Promise<TournamentDto> {
    const tournament = await runTracked({ actorId: createdById }, async ({ tx, audit, emit }) => {
      const created = await tournamentRepository.create(
        { ...input, startDate: toDateOnly(input.startDate), endDate: toDateOnly(input.endDate), createdById },
        tx,
      );
      await audit({ action: 'CREATE', entityType: 'tournament', entityId: created.id, after: tournamentSnapshot(created) });
      await emit({ type: 'tournament.updated', aggregateId: created.id, data: { tournamentId: created.id, action: 'CREATE' } });
      return created;
    });
    await cache.bump(TOURNAMENT_CACHE_RESOURCE);
    return toTournamentDto(tournament);
  },

  async update(id: string, input: UpdateTournamentInput): Promise<TournamentDto> {
    const updated = await runTracked({ lockTournamentId: id }, async ({ tx, audit, emit }) => {
      const current = await tournamentRepository.findById(id, tx);
      if (!current) throw notFound('El torneo no existe');
      if (isFrozen(current.status)) throw notEditable();

      // El rango de fechas se valida con los valores resultantes, no solo con los enviados
      const range = {
        startDate: input.startDate ?? fromDateOnly(current.startDate),
        endDate: input.endDate ?? fromDateOnly(current.endDate),
      };
      if (!hasValidDateRange(range)) {
        throw badRequest(
          'Los datos enviados no son válidos',
          [{ field: 'endDate', message: 'La fecha de fin no puede ser anterior a la de inicio' }],
          'INVALID_DATE_RANGE',
        );
      }

      // El cupo no puede quedar por debajo de lo ya inscrito
      if (input.maxPlayers != null && input.maxPlayers < current.registeredCount) throw belowRegistered();

      const { startDate, endDate, ...rest } = input;
      let saved;
      try {
        saved = await tournamentRepository.update(
          id,
          {
            ...rest,
            ...(startDate === undefined ? {} : { startDate: toDateOnly(startDate) }),
            ...(endDate === undefined ? {} : { endDate: toDateOnly(endDate) }),
          },
          tx,
        );
      } catch (error) {
        // Respaldo de la base: el candado ya impide que una inscripción entre a la mitad
        if (String(error).includes('tournaments_registered_count_cap_chk')) throw belowRegistered();
        throw error;
      }
      await audit({
        action: 'UPDATE',
        entityType: 'tournament',
        entityId: id,
        before: tournamentSnapshot(current),
        after: tournamentSnapshot(saved),
      });
      await emit({ type: 'tournament.updated', aggregateId: id, data: { tournamentId: id, action: 'UPDATE' } });
      return saved;
    });
    await cache.bump(TOURNAMENT_CACHE_RESOURCE);
    return toTournamentDto(updated);
  },

  async deactivate(id: string): Promise<TournamentDto> {
    const result = await runTracked({ lockTournamentId: id }, async ({ tx, audit, emit }) => {
      const current = await tournamentRepository.findById(id, tx);
      if (!current) throw notFound('El torneo no existe');
      // La baja repetida no cambia nada y no deja otra fila
      if (!current.isActive) return { row: current, changed: false };
      if (isRunning(current.status)) {
        throw conflict('TOURNAMENT_NOT_EDITABLE', 'El torneo está en juego y no puede darse de baja');
      }
      const saved = await tournamentRepository.update(id, { isActive: false }, tx);
      await audit({
        action: 'DELETE_LOGICAL',
        entityType: 'tournament',
        entityId: id,
        before: tournamentSnapshot(current),
        after: tournamentSnapshot(saved),
      });
      await emit({ type: 'tournament.updated', aggregateId: id, data: { tournamentId: id, action: 'DELETE_LOGICAL' } });
      return { row: saved, changed: true };
    });
    if (result.changed) await cache.bump(TOURNAMENT_CACHE_RESOURCE);
    return toTournamentDto(result.row);
  },

  async listCategories(id: string): Promise<CategoryDto[]> {
    await requireTournament(id);
    return (await tournamentRepository.listCategories(id)).map(toCategoryDto);
  },

  // Vincular es idempotente: si ya estaba vinculada responde igual y no deja bitácora ni evento
  async linkCategory(id: string, categoryId: string): Promise<CategoryDto> {
    const category = await categoryRepository.findById(categoryId);

    const changed = await runTracked({ lockTournamentId: id }, async ({ tx, audit, emit }) => {
      const tournament = await tournamentRepository.findById(id, tx);
      if (!tournament) throw notFound('El torneo no existe');
      if (isFrozen(tournament.status)) throw notEditable();
      if (!category?.isActive) throw referenceNotFound('categoryId', 'La categoría no existe o está inactiva');

      const before = await tournamentRepository.linkedCategoryIds(id, tx);
      if (before.includes(categoryId)) return false;

      try {
        await tournamentRepository.createLink(id, categoryId, tx);
      } catch (error) {
        if (isForeignKeyViolation(error)) throw referenceNotFound('categoryId', 'La categoría no existe');
        throw error;
      }
      await audit({
        action: 'UPDATE',
        entityType: 'tournament',
        entityId: id,
        before: categoryLinkSnapshot(id, before),
        after: categoryLinkSnapshot(id, [...before, categoryId]),
      });
      await emit({
        type: 'tournament.structure_changed',
        aggregateId: id,
        data: { tournamentId: id, entityType: 'tournament_category', entityId: categoryId, action: 'LINK' },
      });
      return true;
    });

    if (changed) await cache.bump(TOURNAMENT_CACHE_RESOURCE);
    return toCategoryDto(category!);
  },

  async unlinkCategory(id: string, categoryId: string): Promise<{ message: string }> {
    const changed = await runTracked({ lockTournamentId: id }, async ({ tx, audit, emit }) => {
      const tournament = await tournamentRepository.findById(id, tx);
      if (!tournament) throw notFound('El torneo no existe');
      if (isFrozen(tournament.status)) throw notEditable();

      const before = await tournamentRepository.linkedCategoryIds(id, tx);
      if ((await tournamentRepository.deleteLink(id, categoryId, tx)) === 0) return false;

      await audit({
        action: 'UPDATE',
        entityType: 'tournament',
        entityId: id,
        before: categoryLinkSnapshot(id, before),
        after: categoryLinkSnapshot(id, before.filter((linked) => linked !== categoryId)),
      });
      await emit({
        type: 'tournament.structure_changed',
        aggregateId: id,
        data: { tournamentId: id, entityType: 'tournament_category', entityId: categoryId, action: 'UNLINK' },
      });
      return true;
    });

    if (changed) await cache.bump(TOURNAMENT_CACHE_RESOURCE);
    return { message: 'Categoría desvinculada del torneo' };
  },
};
