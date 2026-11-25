import { can, scopeFilter, type ScopeFilter } from '../../domain/permissions/can.js';
import type { Permission } from '../../domain/permissions/catalog.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { forbidden, notFound } from '../../shared/errors.js';
import { permissionService } from '../auth/permission.service.js';
import { tournamentRepository } from '../tournaments/tournament.repository.js';

export type ScopedTournament = NonNullable<Awaited<ReturnType<typeof tournamentRepository.findById>>>;

// Qué torneos puede consultar el usuario en un reporte: uno concreto que ya se comprobó, o todo su alcance
export type ReportScope = { kind: 'tournament'; tournament: ScopedTournament } | { kind: 'filter'; filter: ScopeFilter };

export interface ResolveScopeInput {
  userId: string;
  permission: Permission;
  tournamentId?: string | undefined;
}

// Con torneo: 404 si no existe o está dado de baja y 403 OUT_OF_SCOPE si no tiene ámbito sobre él.
// Sin torneo: todos los torneos, o los de sus asignaciones y los que creó; sin ninguno el alcance queda vacío
export async function resolveScope({ userId, permission, tournamentId }: ResolveScopeInput): Promise<ReportScope> {
  const assignments = await permissionService.assignmentsOf(userId);

  if (tournamentId === undefined) return { kind: 'filter', filter: scopeFilter(assignments, permission, userId) };

  const tournament = await tournamentRepository.findById(tournamentId);
  if (!tournament?.isActive) throw notFound('El torneo no existe');

  const allowed = can(assignments, permission, { userId, tournamentId: tournament.id, ownerId: tournament.createdById });
  if (!allowed) throw forbidden('OUT_OF_SCOPE', 'No tienes permiso sobre este torneo');
  return { kind: 'tournament', tournament };
}

// Un alcance sin torneos alcanzables: la consulta responde vacío sin ir a la base
export function isEmptyScope(scope: ReportScope): boolean {
  return scope.kind === 'filter' && !scope.filter.all && scope.filter.tournamentIds.length === 0 && scope.filter.ownerId === null;
}

export interface TournamentFilters {
  // Rango sobre la fecha de inicio del torneo
  desde?: Date | undefined;
  hasta?: Date | undefined;
  categoriaId?: string | undefined;
}

// Torneos del alcance que cumplen además los filtros de fecha de inicio y categoría vinculada
export function filteredTournamentWhere(scope: ReportScope, filters: TournamentFilters): Prisma.TournamentWhereInput {
  const parts: Prisma.TournamentWhereInput[] = [scopeTournamentWhere(scope)];
  if (filters.desde !== undefined || filters.hasta !== undefined) {
    parts.push({
      startDate: {
        ...(filters.desde === undefined ? {} : { gte: filters.desde }),
        ...(filters.hasta === undefined ? {} : { lte: filters.hasta }),
      },
    });
  }
  if (filters.categoriaId !== undefined) parts.push({ categories: { some: { categoryId: filters.categoriaId } } });
  return { AND: parts };
}

// Condición sobre los torneos activos del alcance, lista para un `where` de Prisma
export function scopeTournamentWhere(scope: ReportScope): Prisma.TournamentWhereInput {
  if (scope.kind === 'tournament') return { id: scope.tournament.id, isActive: true };
  const { filter } = scope;
  if (filter.all) return { isActive: true };
  return {
    isActive: true,
    OR: [
      ...(filter.tournamentIds.length > 0 ? [{ id: { in: filter.tournamentIds } }] : []),
      ...(filter.ownerId === null ? [] : [{ createdById: filter.ownerId }]),
    ],
  };
}
