import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { bearer, grantScopedRole, sessionWithRole } from '../helpers/auth.js';
import { prisma, resetDb } from '../helpers/db.js';
import { GOLDEN_GAMES, GOLDEN_PLAYERS, seedStandings } from '../helpers/standings.js';

const app = createApp();
const MISSING_ID = '0192b3c4-5d6e-7f80-8192-a3b4c5d6e7f8';

describe('balance de ingresos y ocupación (RF29, RF30, ADR-022)', () => {
  beforeEach(resetDb);
  afterAll(async () => {
    await prisma.$disconnect();
  });

  const balance = (token: string, query = '') => request(app).get(`/api/v1/reportes/balance${query}`).set(...bearer(token));

  // Seis inscritos de una categoría de 33.33: p1, p2 y p3 pagaron, p4 y p5 deben, y p6 canceló (aunque jugó)
  const priced = async (options: Partial<Parameters<typeof seedStandings>[0]> = {}) => {
    const seeded = await seedStandings({
      players: GOLDEN_PLAYERS,
      games: GOLDEN_GAMES,
      tournament: { maxPlayers: 12, name: 'Abierto de pagos' },
      ...options,
    });
    await prisma.category.updateMany({
      where: { id: seeded.categoryIds.get('A')! },
      data: { defaultCost: 33.33 },
    });
    await prisma.registration.updateMany({
      where: { tournamentId: seeded.tournament.id, playerId: { in: [seeded.ids.p1!, seeded.ids.p2!, seeded.ids.p3!] } },
      data: { paymentStatus: 'CONFIRMED' },
    });
    await prisma.registration.updateMany({
      where: { tournamentId: seeded.tournament.id, playerId: seeded.ids.p6! },
      data: { status: 'CANCELLED', cancelledAt: new Date() },
    });
    return seeded;
  };

  it('[RF29] los importes coinciden con el cálculo manual: 3 × 33.33 confirmados y 2 × 33.33 pendientes', async () => {
    const { tournament, categoryIds } = await priced();
    const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');

    const res = await balance(token).expect(200);

    const expected = {
      active: 5,
      cancelled: 1,
      confirmedCount: 3,
      pendingCount: 2,
      confirmedAmount: 99.99,
      pendingAmount: 66.66,
      totalAmount: 166.65,
    };
    expect(res.body.totals).toEqual(expected);
    expect(res.body.tournaments).toEqual([
      { tournamentId: tournament.id, name: 'Abierto de pagos', capacity: 12, occupancy: 41.7, ...expected },
    ]);
    expect(res.body.categories).toEqual([
      { tournamentId: tournament.id, categoryId: categoryIds.get('A'), categoryName: `A · ${tournament.id}`, ...expected },
    ]);
  });

  it('un torneo sin cupo no informa porcentaje de ocupación y una categoría gratuita no genera ingresos', async () => {
    const { tournament, categoryIds } = await priced({ tournament: { maxPlayers: null } });
    await prisma.category.update({ where: { id: categoryIds.get('A')! }, data: { defaultCost: 0 } });
    const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');

    const res = await balance(token, `?torneoId=${tournament.id}`).expect(200);

    expect(res.body.tournaments[0]).toMatchObject({ capacity: null, occupancy: null, active: 5 });
    expect(res.body.totals).toMatchObject({ confirmedAmount: 0, pendingAmount: 0, totalAmount: 0, active: 5 });
  });

  it('una inscripción cancelada con el pago confirmado no suma ingresos', async () => {
    const { tournament, ids } = await priced();
    await prisma.registration.updateMany({
      where: { tournamentId: tournament.id, playerId: ids.p6! },
      data: { paymentStatus: 'CONFIRMED' },
    });
    const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');

    const res = await balance(token).expect(200);

    expect(res.body.totals).toMatchObject({ cancelled: 1, confirmedCount: 3, confirmedAmount: 99.99 });
  });

  it('con categoriaId las cifras son las de esa categoría', async () => {
    const { categoryIds } = await priced({ categories: { p2: 'B', p3: 'B', p5: 'B' } });
    await prisma.category.update({ where: { id: categoryIds.get('B')! }, data: { defaultCost: 50, name: 'Infantil' } });
    const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');

    const all = await balance(token).expect(200);
    const onlyB = await balance(token, `?categoriaId=${categoryIds.get('B')}`).expect(200);

    // B: p2 y p3 pagaron (2 × 50) y p5 debe (50)
    expect(onlyB.body.totals).toMatchObject({ active: 3, confirmedAmount: 100, pendingAmount: 50, totalAmount: 150 });
    expect(onlyB.body.categories).toHaveLength(1);
    expect(onlyB.body.categories[0]).toMatchObject({ categoryName: 'Infantil' });
    expect(all.body.categories).toHaveLength(2);
  });

  it('desde y hasta filtran por la fecha de inicio del torneo', async () => {
    await priced({ tournament: { startDate: new Date('2026-03-01T00:00:00.000Z'), endDate: new Date('2026-03-02T00:00:00.000Z') } });
    await priced({ tournament: { startDate: new Date('2026-09-01T00:00:00.000Z'), endDate: new Date('2026-09-02T00:00:00.000Z') } });
    const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');

    const res = await balance(token, '?desde=2026-08-01&hasta=2026-10-01').expect(200);

    expect(res.body.tournaments).toHaveLength(1);
    expect(res.body.totals.active).toBe(5);
  });

  it('sin torneos responde 200 con todo en cero', async () => {
    const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');

    const res = await balance(token).expect(200);

    expect(res.body).toEqual({
      totals: {
        active: 0,
        cancelled: 0,
        confirmedCount: 0,
        pendingCount: 0,
        confirmedAmount: 0,
        pendingAmount: 0,
        totalAmount: 0,
      },
      tournaments: [],
      categories: [],
    });
  });

  it('acepta el alias /reports/balance y rechaza parámetros inválidos con 422', async () => {
    const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');

    await request(app).get('/api/v1/reports/balance').set(...bearer(token)).expect(200);
    await balance(token, '?torneoId=abc').expect(422);
    await balance(token, '?desde=2026-07-01&hasta=2026-06-01').expect(422);
  });

  describe('permisos y ámbito (ADR-022)', () => {
    it('401 sin token', async () => {
      await request(app).get('/api/v1/reportes/balance').expect(401);
    });

    it('200 para tesorería, la federación y un organizador con su torneo', async () => {
      const { tournament } = await priced();
      const treasurer = await sessionWithRole(app, 'TREASURER');
      const admin = await sessionWithRole(app, 'FEDERATION_ADMIN');
      const organizer = await sessionWithRole(app);
      await grantScopedRole(organizer.user.id, 'ORGANIZER', 'TOURNAMENT', tournament.id);

      for (const { token } of [treasurer, admin, organizer]) {
        const res = await balance(token).expect(200);
        expect(res.body.totals.active).toBe(5);
      }
    });

    it('403 FORBIDDEN con un rol sin report:balance y sin rol', async () => {
      for (const role of [undefined, 'ARBITER', 'CHIEF_ARBITER', 'PLAYER']) {
        const { token } = await sessionWithRole(app, role);
        const res = await balance(token).expect(403);
        expect(res.body).toMatchObject({ code: 'FORBIDDEN' });
      }
    });

    it('[C-10] el alcance se respeta: un organizador solo ve el balance de sus torneos', async () => {
      const { tournament: assigned } = await priced();
      const { tournament: foreign } = await priced();
      const { token, user } = await sessionWithRole(app);
      await grantScopedRole(user.id, 'ORGANIZER', 'TOURNAMENT', assigned.id);

      const res = await balance(token).expect(200);
      const denied = await balance(token, `?torneoId=${foreign.id}`).expect(403);
      await balance(token, `?torneoId=${MISSING_ID}`).expect(404);

      expect(res.body.tournaments.map((row: { tournamentId: string }) => row.tournamentId)).toEqual([assigned.id]);
      expect(denied.body).toMatchObject({ code: 'OUT_OF_SCOPE' });
    });

    it('un rol sin torneos alcanzables recibe el balance en cero', async () => {
      await priced();
      const { token, user } = await sessionWithRole(app);
      await grantScopedRole(user.id, 'STATE_ADMIN', 'STATE', MISSING_ID);

      const res = await balance(token).expect(200);

      expect(res.body.tournaments).toEqual([]);
      expect(res.body.totals.totalAmount).toBe(0);
    });
  });
});
