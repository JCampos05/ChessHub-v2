import { z } from 'zod';
import { TIEBREAK_CRITERIA, type TiebreakCriterion } from '../../domain/tiebreaks/criteria.js';
import { withAliases } from '../../shared/aliases.js';
import { paginationQuerySchema } from '../../shared/pagination.js';
import { csvList } from '../../shared/query-lists.js';
import { hasValidRange, invalidRangeIssue, rangeBound } from '../../shared/time-range.js';

export const REPORT_KINDS = ['clasificacion', 'analitica', 'balance'] as const;
export type ReportKind = (typeof REPORT_KINDS)[number];

const KIND_NAMES: Readonly<Record<string, ReportKind>> = {
  clasificacion: 'clasificacion',
  standings: 'clasificacion',
  analitica: 'analitica',
  analytics: 'analitica',
  balance: 'balance',
};

// Tipo de reporte pedido, sin distinguir mayúsculas ni acentos; undefined si no es uno conocido
export function parseReportKind(value: unknown): ReportKind | undefined {
  if (typeof value !== 'string') return undefined;
  const normalized = value
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');
  return Object.hasOwn(KIND_NAMES, normalized) ? KIND_NAMES[normalized] : undefined;
}

// Tipo de reporte de una exportación según la query sin validar; sin indicarlo es la clasificación
export function requestedReportKind(query: unknown): ReportKind | undefined {
  if (typeof query !== 'object' || query === null) return 'clasificacion';
  const raw = query as Record<string, unknown>;
  const value = raw['reporte'] ?? raw['report'] ?? raw['tipo'];
  return value === undefined ? 'clasificacion' : parseReportKind(value);
}

const aliases = withAliases({
  torneoId: ['tournamentId', 'torneo_id', 'torneo'],
  categoriaId: ['categoryId', 'categoria_id', 'categoria'],
  desde: ['from'],
  hasta: ['to'],
  desempates: ['tiebreaks', 'criterios'],
  reporte: ['report', 'tipo'],
});

const uuid = (label: string) => z.uuid({ error: `${label} no es un identificador válido` });

const criterion = z.string().transform((value, ctx): TiebreakCriterion => {
  const normalized = value.trim().toUpperCase().replace(/[\s-]+/g, '_');
  const found = TIEBREAK_CRITERIA.find((candidate) => candidate === normalized);
  if (found === undefined) {
    ctx.addIssue({ code: 'custom', message: `Criterio de desempate no válido. Usa ${TIEBREAK_CRITERIA.join(', ')}` });
    return z.NEVER;
  }
  return found;
});

const reportKind = z.string({ error: 'El reporte debe ser texto' }).transform((value, ctx): ReportKind => {
  const kind = parseReportKind(value);
  if (kind === undefined) {
    ctx.addIssue({ code: 'custom', message: `El reporte debe ser ${REPORT_KINDS.join(', ')}` });
    return z.NEVER;
  }
  return kind;
});

const filters = {
  torneoId: uuid('El torneo').optional(),
  categoriaId: uuid('La categoría').optional(),
  desde: rangeBound('start').optional(),
  hasta: rangeBound('end').optional(),
};

const paging = {
  page: paginationQuerySchema.shape.page,
  limit: paginationQuerySchema.shape.limit,
};

const tiebreakOrder = { desempates: csvList(criterion).optional() };

// Clasificación (con torneo) o lista de torneos con su podio (sin torneo)
export const standingsQuerySchema = z.preprocess(
  aliases,
  z.object({ ...filters, ...paging, ...tiebreakOrder }).refine(hasValidRange, invalidRangeIssue),
);

// Analítica y balance: agregados sin paginación
export const aggregateQuerySchema = z.preprocess(aliases, z.object(filters).refine(hasValidRange, invalidRangeIssue));

// Exportaciones: el tipo de reporte y los filtros del reporte elegido
export const exportQuerySchema = z.preprocess(
  aliases,
  z.object({ ...filters, ...tiebreakOrder, reporte: reportKind.default('clasificacion')}).refine(hasValidRange, invalidRangeIssue),
);

// Rutas auxiliares de un torneo: el torneo va en la ruta
export const tournamentStandingsQuerySchema = z.preprocess(
  aliases,
  z.object({ categoriaId: filters.categoriaId, ...paging, ...tiebreakOrder }),
);

export const tournamentTiebreaksQuerySchema = z.preprocess(aliases, z.object({ ...tiebreakOrder }));

export type StandingsQuery = z.infer<typeof standingsQuerySchema>;
export type AggregateQuery = z.infer<typeof aggregateQuerySchema>;
export type ExportQuery = z.infer<typeof exportQuerySchema>;
export type TournamentStandingsQuery = z.infer<typeof tournamentStandingsQuerySchema>;
export type TournamentTiebreaksQuery = z.infer<typeof tournamentTiebreaksQuerySchema>;
