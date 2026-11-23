import { describe, expect, it } from 'vitest';
import {
  buildBalance,
  toCents,
  type BalanceCategory,
  type BalanceRegistration,
  type BalanceTournament,
} from '../../../src/domain/reports/balance.js';

const registration = (
  tournamentId: string,
  categoryId: string,
  status: BalanceRegistration['status'],
  paymentStatus: BalanceRegistration['paymentStatus'],
): BalanceRegistration => ({ tournamentId, categoryId, status, paymentStatus });

describe('[RF29] toCents', () => {
  it('convierte a centavos enteros sin errores de coma flotante', () => {
    expect(toCents(33.33)).toBe(3333);
    expect(toCents(0.1 + 0.2)).toBe(30);
    expect(toCents(10)).toBe(1000);
    expect(toCents(0)).toBe(0);
  });

  it('redondea a centavos lo que traiga más decimales', () => {
    expect(toCents(19.999)).toBe(2000);
    expect(toCents(19.994)).toBe(1999);
  });
});

describe('[RF29][RF30] balance por torneo y categoría', () => {
  const tournaments: BalanceTournament[] = [
    { tournamentId: 't1', maxPlayers: 8 },
    { tournamentId: 't2', maxPlayers: null },
    { tournamentId: 't3', maxPlayers: 10 },
  ];
  const categories: BalanceCategory[] = [
    { categoryId: 'c1', costCents: 3333 },
    { categoryId: 'c2', costCents: 0 },
  ];
  const registrations: BalanceRegistration[] = [
    registration('t1', 'c1', 'ACTIVE', 'CONFIRMED'),
    registration('t1', 'c1', 'ACTIVE', 'CONFIRMED'),
    registration('t1', 'c1', 'ACTIVE', 'CONFIRMED'),
    registration('t1', 'c1', 'ACTIVE', 'PENDING'),
    registration('t1', 'c1', 'CANCELLED', 'CONFIRMED'),
    registration('t1', 'c2', 'ACTIVE', 'PENDING'),
    registration('t2', 'c1', 'ACTIVE', 'PENDING'),
    registration('t2', 'c1', 'ACTIVE', 'PENDING'),
  ];
  const report = buildBalance({ tournaments, categories, registrations });

  it('suma los importes en centavos: 3 × 33.33 = 99.99 exactos', () => {
    const t1 = report.categories.find((row) => row.tournamentId === 't1' && row.categoryId === 'c1');

    expect(t1).toEqual({
      tournamentId: 't1',
      categoryId: 'c1',
      active: 4,
      cancelled: 1,
      confirmedCount: 3,
      pendingCount: 1,
      confirmedAmount: 99.99,
      pendingAmount: 33.33,
      totalAmount: 133.32,
    });
  });

  it('una inscripción cancelada no suma ingresos aunque su pago estuviera confirmado', () => {
    const t1 = report.tournaments.find((row) => row.tournamentId === 't1');

    expect(t1?.cancelled).toBe(1);
    expect(t1?.confirmedAmount).toBe(99.99);
  });

  it('una categoría de costo 0 cuenta inscripciones pero no importes', () => {
    const c2 = report.categories.find((row) => row.categoryId === 'c2');

    expect(c2).toMatchObject({ active: 1, pendingCount: 1, confirmedAmount: 0, pendingAmount: 0, totalAmount: 0 });
  });

  it('resume por torneo con la ocupación frente al cupo', () => {
    const [t1, t2] = report.tournaments;

    expect(t1).toEqual({
      tournamentId: 't1',
      capacity: 8,
      active: 5,
      cancelled: 1,
      confirmedCount: 3,
      pendingCount: 2,
      confirmedAmount: 99.99,
      pendingAmount: 33.33,
      totalAmount: 133.32,
      occupancy: 62.5,
    });
    expect(t2).toMatchObject({ tournamentId: 't2', active: 2, pendingAmount: 66.66, totalAmount: 66.66 });
  });

  it('un torneo sin cupo definido no tiene porcentaje de ocupación', () => {
    expect(report.tournaments.find((row) => row.tournamentId === 't2')).toMatchObject({ capacity: null, occupancy: null });
  });

  it('un cupo de 0 tampoco tiene porcentaje (no se divide entre cero)', () => {
    const result = buildBalance({ tournaments: [{ tournamentId: 't', maxPlayers: 0 }], categories: [], registrations: [] });

    expect(result.tournaments[0]).toMatchObject({ capacity: 0, occupancy: null });
  });

  it('un torneo sin inscripciones aparece en ceros y sin filas de categoría', () => {
    expect(report.tournaments.find((row) => row.tournamentId === 't3')).toEqual({
      tournamentId: 't3',
      capacity: 10,
      active: 0,
      cancelled: 0,
      confirmedCount: 0,
      pendingCount: 0,
      confirmedAmount: 0,
      pendingAmount: 0,
      totalAmount: 0,
      occupancy: 0,
    });
    expect(report.categories.some((row) => row.tournamentId === 't3')).toBe(false);
  });

  it('el total general coincide con la suma de los torneos', () => {
    expect(report.totals).toEqual({
      active: 7,
      cancelled: 1,
      confirmedCount: 3,
      pendingCount: 4,
      confirmedAmount: 99.99,
      pendingAmount: 99.99,
      totalAmount: 199.98,
    });
  });

  it('confirmados más pendientes son siempre el total de las inscripciones activas', () => {
    for (const row of [...report.tournaments, ...report.categories, report.totals]) {
      expect(row.confirmedCount + row.pendingCount).toBe(row.active);
      expect(Math.round((row.confirmedAmount + row.pendingAmount) * 100)).toBe(Math.round(row.totalAmount * 100));
    }
  });

  it('ordena por torneo y por categoría, sin depender del orden de entrada', () => {
    const shuffled = buildBalance({
      tournaments: [...tournaments].reverse(),
      categories,
      registrations: [...registrations].reverse(),
    });

    expect(shuffled.categories.map((row) => [row.tournamentId, row.categoryId])).toEqual([
      ['t1', 'c1'],
      ['t1', 'c2'],
      ['t2', 'c1'],
    ]);
    expect(shuffled.tournaments.map((row) => row.tournamentId)).toEqual(['t1', 't2', 't3']);
  });

  it('una categoría sin costo conocido vale 0 y una inscripción de un torneo fuera de la lista se ignora', () => {
    const result = buildBalance({
      tournaments: [{ tournamentId: 't1', maxPlayers: null }],
      categories: [],
      registrations: [registration('t1', 'desconocida', 'ACTIVE', 'CONFIRMED'), registration('otro', 'c1', 'ACTIVE', 'CONFIRMED')],
    });

    expect(result.totals).toMatchObject({ active: 1, confirmedCount: 1, confirmedAmount: 0, totalAmount: 0 });
    expect(result.categories).toHaveLength(1);
  });

  it('sin datos devuelve todo en ceros', () => {
    expect(buildBalance({ tournaments: [], categories: [], registrations: [] })).toEqual({
      tournaments: [],
      categories: [],
      totals: {
        active: 0,
        cancelled: 0,
        confirmedCount: 0,
        pendingCount: 0,
        confirmedAmount: 0,
        pendingAmount: 0,
        totalAmount: 0,
      },
    });
  });

  it('no modifica los datos de entrada', () => {
    expect(() =>
      buildBalance({
        tournaments: Object.freeze(tournaments.map((row) => Object.freeze({ ...row }))),
        categories: Object.freeze(categories.map((row) => Object.freeze({ ...row }))),
        registrations: Object.freeze(registrations.map((row) => Object.freeze({ ...row }))),
      }),
    ).not.toThrow();
  });
});
