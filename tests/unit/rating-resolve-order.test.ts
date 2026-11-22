import { describe, expect, it } from 'vitest';
import { currentRatings, resolveRating, type RatingRecord } from '../../src/domain/ratings/resolve.js';

const day = (value: string) => new Date(`${value}T00:00:00.000Z`);
const asOf = day('2026-11-15');

const record = (value: number, validFrom: string, stateCode: string | null = null): RatingRecord => ({
  system: 'STATE',
  pace: 'STANDARD',
  stateCode,
  value,
  validFrom: day(validFrom),
});

describe('rating vigente: orden de los registros y desempate entre estados (P-41, C-41)', () => {
  it('un registro más antiguo que llega después no reemplaza al más reciente', () => {
    const newer = { ...record(1600, '2026-06-01'), system: 'FIDE' as const };
    const older = { ...record(1500, '2026-01-01'), system: 'FIDE' as const };

    expect(currentRatings([newer, older], asOf).map((r) => r.value)).toEqual([1600]);
    expect(currentRatings([older, newer], asOf).map((r) => r.value)).toEqual([1600]);
  });

  it('a igual vigencia, entre estados gana el de código menor; sin estado precede a cualquiera', () => {
    const records = [record(1400, '2026-01-01', 'SIN'), record(1450, '2026-01-01', 'BCN'), record(1300, '2026-01-01')];

    const resolved = resolveRating(records, { system: 'STATE', pace: 'STANDARD', stateCode: null }, asOf);

    expect(resolved).toMatchObject({ value: 1300, stateCode: null });
    expect(
      resolveRating(records.slice(0, 2), { system: 'STATE', pace: 'STANDARD', stateCode: null }, asOf),
    ).toMatchObject({ value: 1450, stateCode: 'BCN' });
  });

  it('con un estado preferido solo cuentan los de ese estado, aunque haya otros más recientes', () => {
    const records = [record(1400, '2026-01-01', 'SIN'), record(1700, '2026-09-01', 'BCN')];

    expect(resolveRating(records, { system: 'STATE', pace: 'STANDARD', stateCode: 'SIN' }, asOf)).toMatchObject({
      value: 1400,
      stateCode: 'SIN',
    });
  });

  it('el estatal más reciente gana sobre uno anterior de otro estado cuando no se prefiere ninguno', () => {
    const records = [record(1400, '2026-01-01', 'SIN'), record(1700, '2026-09-01', 'BCN')];

    expect(resolveRating(records, { system: 'STATE', pace: 'STANDARD', stateCode: null }, asOf)).toMatchObject({
      value: 1700,
      stateCode: 'BCN',
    });
  });
});
