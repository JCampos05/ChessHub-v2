import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { isEmptyScope, resolveScope, scopeTournamentWhere } from '../../src/modules/reporting/report.scope.js';
import { AppError } from '../../src/shared/errors.js';
import { grantScopedRole, sessionWithRole } from '../helpers/auth.js';
import { prisma, resetDb } from '../helpers/db.js';
import { makeTournament } from '../helpers/factories.js';

const app = createApp();

const failureOf = (promise: Promise<unknown>) => promise.then(() => null, (error: unknown) => error);

describe('ámbito de los reportes (RF27, C-10, C-11, ADR-022)', () => {
  beforeEach(resetDb);
  afterAll(async () => {
    await prisma.$disconnect();
  });

  // Ids de los torneos activos que alcanza un ámbito
  const reachable = async (scope: Awaited<ReturnType<typeof resolveScope>>) => {
    const rows = isEmptyScope(scope) ? [] : await prisma.tournament.findMany({ where: scopeTournamentWhere(scope), select: { id: true } });
    return rows.map((row) => row.id).sort();
  };

  it('[RF27] un administrador federativo obtiene alcance total, sin torneo concreto', async () => {
    const { user } = await sessionWithRole(app, 'FEDERATION_ADMIN');
    const [a, b] = [await makeTournament(), await makeTournament()];

    const scope = await resolveScope({ userId: user.id, permission: 'report:read' });

    expect(scope).toEqual({ kind: 'filter', filter: { all: true } });
    expect(await reachable(scope)).toEqual([a.id, b.id].sort());
  });

  it('[RF27] el alcance total no incluye los torneos dados de baja', async () => {
    const { user } = await sessionWithRole(app, 'FEDERATION_ADMIN');
    const active = await makeTournament();
    await makeTournament({ isActive: false });

    expect(await reachable(await resolveScope({ userId: user.id, permission: 'report:read' }))).toEqual([active.id]);
  });

  it('[RF27] un organizador solo alcanza sus torneos asignados y los que creó, nunca los ajenos', async () => {
    const { user } = await sessionWithRole(app);
    const assigned = await makeTournament();
    const created = await makeTournament({ createdById: user.id });
    const foreign = await makeTournament();
    await grantScopedRole(user.id, 'ORGANIZER', 'TOURNAMENT', assigned.id);

    const scope = await resolveScope({ userId: user.id, permission: 'report:read' });

    expect(scope).toEqual({ kind: 'filter', filter: { all: false, tournamentIds: [assigned.id], ownerId: user.id } });
    const ids = await reachable(scope);
    expect(ids).toEqual([assigned.id, created.id].sort());
    expect(ids).not.toContain(foreign.id);
  });

  it('[RF27] un rol sin torneos obtiene un alcance vacío, no un error', async () => {
    const { user } = await sessionWithRole(app);
    await makeTournament();

    const scope = await resolveScope({ userId: user.id, permission: 'report:read' });

    expect(isEmptyScope(scope)).toBe(true);
    expect(await reachable(scope)).toEqual([]);
  });

  it('[ADR-022] el alcance depende del permiso: tesorería ve el balance pero no la clasificación', async () => {
    const { user } = await sessionWithRole(app, 'TREASURER');
    const tournament = await makeTournament();

    const balance = await resolveScope({ userId: user.id, permission: 'report:balance' });
    const standings = await resolveScope({ userId: user.id, permission: 'report:read' });

    expect(await reachable(balance)).toEqual([tournament.id]);
    expect(isEmptyScope(standings)).toBe(true);
  });

  describe('con un torneo concreto', () => {
    it('devuelve el torneo cuando el usuario tiene ámbito federativo', async () => {
      const { user } = await sessionWithRole(app, 'FEDERATION_ADMIN');
      const tournament = await makeTournament();

      const scope = await resolveScope({ userId: user.id, permission: 'report:read', tournamentId: tournament.id });

      expect(scope).toMatchObject({ kind: 'tournament', tournament: { id: tournament.id } });
      expect(await reachable(scope)).toEqual([tournament.id]);
    });

    it('lo devuelve a su creador y a quien tiene una asignación sobre él', async () => {
      const { user: owner } = await sessionWithRole(app);
      const { user: assignee } = await sessionWithRole(app);
      const tournament = await makeTournament({ createdById: owner.id });
      await grantScopedRole(owner.id, 'ORGANIZER', 'TOURNAMENT', tournament.id);
      await grantScopedRole(assignee.id, 'ORGANIZER', 'TOURNAMENT', tournament.id);

      for (const userId of [owner.id, assignee.id]) {
        const scope = await resolveScope({ userId, permission: 'report:read', tournamentId: tournament.id });
        expect(scope).toMatchObject({ kind: 'tournament', tournament: { id: tournament.id } });
      }
    });

    it('[C-10] con el torneo de otro responde 403 OUT_OF_SCOPE', async () => {
      const { user } = await sessionWithRole(app);
      const own = await makeTournament({ createdById: user.id });
      const foreign = await makeTournament();
      await grantScopedRole(user.id, 'ORGANIZER', 'TOURNAMENT', own.id);

      const failure = await failureOf(resolveScope({ userId: user.id, permission: 'report:read', tournamentId: foreign.id }));

      expect(failure).toBeInstanceOf(AppError);
      expect(failure).toMatchObject({ statusCode: 403, code: 'OUT_OF_SCOPE' });
    });

    it('[C-10] un permiso sobre otro torneo no alcanza el pedido aunque tenga el mismo rol', async () => {
      const { user } = await sessionWithRole(app);
      const assigned = await makeTournament();
      const requested = await makeTournament();
      await grantScopedRole(user.id, 'ORGANIZER', 'TOURNAMENT', assigned.id);

      const failure = await failureOf(resolveScope({ userId: user.id, permission: 'report:read', tournamentId: requested.id }));

      expect(failure).toMatchObject({ statusCode: 403, code: 'OUT_OF_SCOPE' });
    });

    it('un torneo inexistente responde 404', async () => {
      const { user } = await sessionWithRole(app, 'FEDERATION_ADMIN');

      const failure = await failureOf(
        resolveScope({ userId: user.id, permission: 'report:read', tournamentId: '0192b3c4-5d6e-7f80-8192-a3b4c5d6e7f8' }),
      );

      expect(failure).toMatchObject({ statusCode: 404, code: 'NOT_FOUND' });
    });

    it('un torneo dado de baja responde 404 incluso al federativo', async () => {
      const { user } = await sessionWithRole(app, 'FEDERATION_ADMIN');
      const tournament = await makeTournament({ isActive: false });

      const failure = await failureOf(resolveScope({ userId: user.id, permission: 'report:read', tournamentId: tournament.id }));

      expect(failure).toMatchObject({ statusCode: 404 });
    });

    it('[C-11] el 404 llega antes que el 403: un torneo inexistente no revela si habría ámbito', async () => {
      const { user } = await sessionWithRole(app);

      const failure = await failureOf(
        resolveScope({ userId: user.id, permission: 'report:read', tournamentId: '0192b3c4-5d6e-7f80-8192-a3b4c5d6e7f8' }),
      );

      expect(failure).toMatchObject({ statusCode: 404 });
    });

    it('un torneo finalizado o cancelado sigue siendo consultable', async () => {
      const { user } = await sessionWithRole(app, 'FEDERATION_ADMIN');
      const finished = await makeTournament({ status: 'FINISHED' });
      const cancelled = await makeTournament({ status: 'CANCELLED' });

      for (const tournament of [finished, cancelled]) {
        const scope = await resolveScope({ userId: user.id, permission: 'report:read', tournamentId: tournament.id });
        expect(scope).toMatchObject({ kind: 'tournament', tournament: { id: tournament.id } });
      }
    });
  });
});
