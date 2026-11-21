import { z } from 'zod';
import { normalizeResult, type FinalResult } from '../../../domain/results/result.js';
import { paginationQuerySchema } from '../../../shared/pagination.js';

export interface RecordResultInput {
  result: FinalResult;
  // Versión de la partida que vio el cliente; si se envía y ya cambió, el resultado se rechaza (409)
  version: number | undefined;
  reason: string | undefined;
}

// Acepta «resultado» y «motivo» como alias y los retira del cuerpo para que .strict() solo rechace campos ajenos
function applyAliases(raw: unknown): unknown {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return raw;
  const { resultado, motivo, ...rest } = raw as Record<string, unknown>;
  return { ...rest, result: rest['result'] ?? resultado, reason: rest['reason'] ?? motivo };
}

const reasonField = z
  .string({ error: 'El motivo debe ser texto' })
  .trim()
  .max(500, 'El motivo admite como máximo 500 caracteres')
  .nullish();

// Cuerpo de PUT/PATCH /partidas/:id/resultado. El resultado admite 1-0, 0-1, 1/2-1/2, blancas, negras, tablas o el código
export const recordResultSchema = z.preprocess(
  applyAliases,
  z
    .strictObject({
      result: z.unknown(),
      version: z
        .number({ error: 'La versión debe ser un número' })
        .int('La versión debe ser un entero')
        .min(1, 'La versión debe ser al menos 1')
        .optional(),
      reason: reasonField,
    })
    .transform((value, ctx): RecordResultInput => {
      const result = normalizeResult(value.result);
      if (result === null) {
        ctx.issues.push({
          code: 'custom',
          input: value,
          path: ['result'],
          message:
            value.result === undefined
              ? 'El resultado es obligatorio'
              : 'Resultado no válido: usa 1-0, 0-1, 1/2-1/2, blancas, negras o tablas',
        });
        return z.NEVER;
      }
      const reason = value.reason === undefined || value.reason === null || value.reason === '' ? undefined : value.reason;
      return { result, version: value.version, reason };
    }),
);

export const resultHistoryQuerySchema = paginationQuerySchema.pick({ page: true, limit: true });
export type ResultHistoryQuery = z.infer<typeof resultHistoryQuerySchema>;

export const pendingGamesQuerySchema = z.preprocess(
  (raw) => {
    if (typeof raw !== 'object' || raw === null) return raw;
    const input = raw as Record<string, unknown>;
    return { ...input, tournamentId: input['tournamentId'] ?? input['torneoId'] };
  },
  paginationQuerySchema.pick({ page: true, limit: true }).extend({
    tournamentId: z.uuid({ error: 'El torneo no es un identificador válido' }).optional(),
  }),
);
export type PendingGamesQuery = z.infer<typeof pendingGamesQuerySchema>;
