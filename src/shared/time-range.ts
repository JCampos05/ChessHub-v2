import { z } from 'zod';

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;

// Límite de un rango de fechas en una consulta: acepta AAAA-MM-DD o fecha y hora ISO 8601 con zona.
// Una fecha sin hora abarca el día completo en UTC: inicio a las 00:00:00.000 y fin a las 23:59:59.999
export function rangeBound(edge: 'start' | 'end') {
  return z.string({ error: 'La fecha debe ser texto' }).trim().transform((value, ctx): Date => {
    if (DATE_ONLY.test(value)) {
      const day = new Date(`${value}T00:00:00.000Z`);
      if (!Number.isNaN(day.getTime()) && day.toISOString().slice(0, 10) === value) {
        return edge === 'start' ? day : new Date(day.getTime() + DAY_MS - 1);
      }
    } else if (z.iso.datetime({ offset: true }).safeParse(value).success) {
      return new Date(value);
    }
    ctx.addIssue({ code: 'custom', message: 'La fecha debe ser AAAA-MM-DD o una fecha y hora ISO 8601' });
    return z.NEVER;
  });
}

export const hasValidRange = (range: { desde?: Date | undefined; hasta?: Date | undefined }) =>
  range.desde === undefined || range.hasta === undefined || range.desde <= range.hasta;

export const invalidRangeIssue = { path: ['desde'], message: 'La fecha inicial no puede ser posterior a la final' };
