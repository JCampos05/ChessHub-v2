import { describe, expect, it } from 'vitest';
import { reportPermission } from '../../../src/modules/reporting/report.access.js';
import {
  aggregateQuerySchema,
  exportQuerySchema,
  parseReportKind,
  requestedReportKind,
  standingsQuerySchema,
  tournamentStandingsQuerySchema,
  tournamentTiebreaksQuerySchema,
} from '../../../src/modules/reporting/report.schemas.js';

const ID = '0192b3c4-5d6e-7f80-8192-a3b4c5d6e7f8';
const OTHER_ID = '0192b3c4-5d6e-7f80-8192-a3b4c5d6e7f9';

const messages = (result: { success: boolean; error?: { issues: Array<{ message: string }> } }) =>
  result.error?.issues.map((issue) => issue.message) ?? [];

describe('[RF27] esquemas de la consulta de reportes', () => {
  it('sin parámetros es válido y toma la paginación por omisión', () => {
    const result = standingsQuerySchema.safeParse({});

    expect(result.success).toBe(true);
    expect(result.data).toMatchObject({ page: 1, limit: 20 });
    expect(result.data).not.toHaveProperty('torneoId');
  });

  it('acepta los nombres en español y en inglés de cada parámetro', () => {
    const spanish = standingsQuerySchema.parse({ torneoId: ID, categoriaId: OTHER_ID, desde: '2026-01-01', hasta: '2026-12-31' });
    const english = standingsQuerySchema.parse({ tournamentId: ID, categoryId: OTHER_ID, from: '2026-01-01', to: '2026-12-31' });
    const snake = standingsQuerySchema.parse({ torneo_id: ID, categoria_id: OTHER_ID });

    expect(english).toEqual(spanish);
    expect(spanish).toMatchObject({ torneoId: ID, categoriaId: OTHER_ID });
    expect(snake).toMatchObject({ torneoId: ID, categoriaId: OTHER_ID });
  });

  it('el nombre canónico prevalece sobre su alias', () => {
    const result = standingsQuerySchema.parse({ torneoId: ID, tournamentId: OTHER_ID });

    expect(result).toMatchObject({ torneoId: ID });
  });

  it('las fechas sin hora abarcan el día completo en UTC', () => {
    const result = aggregateQuerySchema.parse({ desde: '2026-03-01', hasta: '2026-03-02' }) as { desde: Date; hasta: Date };

    expect(result.desde.toISOString()).toBe('2026-03-01T00:00:00.000Z');
    expect(result.hasta.toISOString()).toBe('2026-03-02T23:59:59.999Z');
  });

  it.each([
    ['torneoId mal formado', { torneoId: 'abc' }, 'El torneo no es un identificador válido'],
    ['categoriaId mal formada', { categoriaId: '123' }, 'La categoría no es un identificador válido'],
    ['fecha inválida', { desde: '2026-02-30' }, 'La fecha debe ser AAAA-MM-DD o una fecha y hora ISO 8601'],
    ['fecha final inválida', { hasta: 'mañana' }, 'La fecha debe ser AAAA-MM-DD o una fecha y hora ISO 8601'],
    ['desde posterior a hasta', { desde: '2026-05-02', hasta: '2026-05-01' }, 'La fecha inicial no puede ser posterior a la final'],
    ['page en cero', { page: '0' }, undefined],
    ['limit excesivo', { limit: '101' }, undefined],
    ['limit en cero', { limit: '0' }, undefined],
    ['page no numérica', { page: 'uno' }, undefined],
  ])('rechaza %s', (_name, query, message) => {
    const result = standingsQuerySchema.safeParse(query);

    expect(result.success).toBe(false);
    if (message !== undefined) expect(messages(result)).toContain(message);
  });

  describe('desempates', () => {
    it('acepta una lista separada por comas, en cualquier capitalización y con guiones o espacios', () => {
      const result = standingsQuerySchema.parse({ desempates: 'wins, buchholz-cut1,sonneborn berger' });

      expect(result).toMatchObject({ desempates: ['WINS', 'BUCHHOLZ_CUT1', 'SONNEBORN_BERGER'] });
    });

    it('acepta tiebreaks como alias y repetir el parámetro', () => {
      const result = standingsQuerySchema.parse({ tiebreaks: ['BUCHHOLZ', 'WINS'] });

      expect(result).toMatchObject({ desempates: ['BUCHHOLZ', 'WINS'] });
    });

    it('descarta los criterios repetidos', () => {
      expect(standingsQuerySchema.parse({ desempates: 'WINS,wins' })).toMatchObject({ desempates: ['WINS'] });
    });

    it('rechaza un criterio desconocido con el mensaje en español', () => {
      const result = standingsQuerySchema.safeParse({ desempates: 'BUCHHOLZ,SUERTE' });

      expect(result.success).toBe(false);
      expect(messages(result).join()).toContain('Criterio de desempate no válido');
      expect(messages(result).join()).toContain('BUCHHOLZ_CUT1');
    });

    it('rechaza una lista vacía', () => {
      expect(standingsQuerySchema.safeParse({ desempates: '' }).success).toBe(false);
    });
  });

  describe('exportaciones', () => {
    it('sin parámetros piden la clasificación', () => {
      expect(exportQuerySchema.parse({})).toMatchObject({ reporte: 'clasificacion' });
    });

    it.each([
      ['clasificacion', 'clasificacion'],
      ['Clasificación', 'clasificacion'],
      ['standings', 'clasificacion'],
      ['analitica', 'analitica'],
      ['ANALÍTICA', 'analitica'],
      ['analytics', 'analitica'],
      ['balance', 'balance'],
    ])('«%s» es el reporte %s', (value, expected) => {
      expect(exportQuerySchema.parse({ reporte: value })).toMatchObject({ reporte: expected });
      expect(exportQuerySchema.parse({ report: value })).toMatchObject({ reporte: expected });
    });

    it('rechaza un reporte desconocido con el mensaje en español', () => {
      const result = exportQuerySchema.safeParse({ reporte: 'finanzas' });

      expect(result.success).toBe(false);
      expect(messages(result)).toContain('El reporte debe ser clasificacion, analitica, balance');
    });

    it('rechaza un reporte que no es texto', () => {
      expect(exportQuerySchema.safeParse({ reporte: ['balance', 'analitica'] }).success).toBe(false);
    });

    it('valida también los filtros del reporte', () => {
      expect(exportQuerySchema.safeParse({ torneoId: 'x' }).success).toBe(false);
      expect(exportQuerySchema.safeParse({ desde: '2026-05-02', hasta: '2026-05-01' }).success).toBe(false);
    });
  });

  describe('rutas auxiliares del torneo', () => {
    it('la clasificación acepta categoría, paginación y desempates, y descarta el resto', () => {
      const result = tournamentStandingsQuerySchema.parse({
        categoriaId: OTHER_ID,
        page: '2',
        limit: '5',
        desempates: 'wins',
        torneoId: ID,
        desde: '2026-01-01',
      });

      expect(result).toEqual({ categoriaId: OTHER_ID, page: 2, limit: 5, desempates: ['WINS'] });
    });

    it('los desempates solo reciben el orden', () => {
      expect(tournamentTiebreaksQuerySchema.parse({})).toEqual({});
      expect(tournamentTiebreaksQuerySchema.parse({ desempates: 'progressive' })).toEqual({ desempates: ['PROGRESSIVE'] });
      expect(tournamentTiebreaksQuerySchema.safeParse({ desempates: 'azar' }).success).toBe(false);
    });
  });

  it('analítica y balance aceptan sin parámetros y rechazan un rango invertido', () => {
    expect(aggregateQuerySchema.safeParse({}).success).toBe(true);
    expect(aggregateQuerySchema.safeParse({ torneoId: ID, categoriaId: OTHER_ID }).success).toBe(true);
    expect(aggregateQuerySchema.safeParse({ desde: '2026-05-02', hasta: '2026-05-01' }).success).toBe(false);
  });
});

describe('[ADR-022] permiso que exige cada reporte', () => {
  it('el balance exige report:balance y los demás report:read', () => {
    expect(reportPermission('balance')).toBe('report:balance');
    expect(reportPermission('clasificacion')).toBe('report:read');
    expect(reportPermission('analitica')).toBe('report:read');
  });

  it('una exportación sin tipo es la clasificación', () => {
    expect(requestedReportKind({})).toBe('clasificacion');
    expect(requestedReportKind(undefined)).toBe('clasificacion');
    expect(requestedReportKind({ torneoId: ID })).toBe('clasificacion');
  });

  it.each([
    [{ reporte: 'balance' }, 'balance'],
    [{ report: 'Balance' }, 'balance'],
    [{ tipo: 'analitica' }, 'analitica'],
    [{ reporte: 'standings' }, 'clasificacion'],
  ] as const)('el tipo de la exportación %j es %s', (query, expected) => {
    expect(requestedReportKind(query)).toBe(expected);
  });

  it('un tipo desconocido o que no es texto no concede el balance', () => {
    expect(requestedReportKind({ reporte: 'finanzas' })).toBeUndefined();
    expect(requestedReportKind({ reporte: ['balance'] })).toBeUndefined();
  });

  it('parseReportKind ignora acentos, mayúsculas y propiedades heredadas', () => {
    expect(parseReportKind('  CLASIFICACIÓN ')).toBe('clasificacion');
    expect(parseReportKind('constructor')).toBeUndefined();
    expect(parseReportKind(3)).toBeUndefined();
  });
});
