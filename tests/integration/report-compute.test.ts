import { afterEach, describe, expect, it, vi } from 'vitest';
import { logger } from '../../src/lib/logger.js';
import { ReportTimeoutError } from '../../src/lib/worker-pool.js';
import {
  createReportCompute,
  createReportPool,
  type ReportPool,
} from '../../src/modules/reporting/report.compute.js';
import { inputRows, type ReportTaskName } from '../../src/modules/reporting/report.tasks.js';
import { AppError } from '../../src/shared/errors.js';
import { STANDINGS_SAMPLE, TASK_SAMPLES } from '../helpers/report-samples.js';

const TASKS: ReportTaskName[] = ['standings', 'analytics', 'balance', 'elo'];
const ROWS = inputRows('standings', STANDINGS_SAMPLE);

describe('cálculo de reportes en línea o en hilo (RNF02 del plan, RF27)', () => {
  const closers: Array<() => Promise<void>> = [];
  afterEach(async () => {
    vi.restoreAllMocks();
    for (const close of closers.splice(0)) await close();
  });

  // Instancia que cierra su pool al terminar la prueba
  const make = (inlineMaxRows: number, createPool?: () => ReportPool) => {
    const created: ReportPool[] = [];
    const compute = createReportCompute({
      inlineMaxRows,
      createPool:
        createPool ??
        (() => {
          const pool = createReportPool({ size: 1, timeoutMs: 20_000 });
          created.push(pool);
          return pool;
        }),
    });
    closers.push(compute.close);
    return { ...compute, created };
  };

  it.each(TASKS)('«%s»: el resultado es idéntico calculado en línea y en un hilo real', async (task) => {
    const inline = make(Number.MAX_SAFE_INTEGER);
    const threaded = make(0);

    const [a, b] = await Promise.all([
      inline.compute(task, TASK_SAMPLES[task] as never),
      threaded.compute(task, TASK_SAMPLES[task] as never),
    ]);

    expect(b).toEqual(a);
    expect(inline.created).toHaveLength(0);
    expect(threaded.created).toHaveLength(1);
  });

  it('por debajo del umbral se calcula en línea y no se crea ningún hilo', async () => {
    const { compute, created } = make(ROWS + 1);

    await compute('standings', STANDINGS_SAMPLE);

    expect(created).toHaveLength(0);
  });

  it('con el umbral igual al número de filas ya se usa un hilo', async () => {
    const { compute, created } = make(ROWS);
    const spy = vi.spyOn(logger, 'debug');

    await compute('standings', STANDINGS_SAMPLE);

    expect(created).toHaveLength(1);
    expect(spy).toHaveBeenCalledWith(expect.objectContaining({ task: 'standings', rows: ROWS }), 'Reporte calculado en hilo');
  });

  it('con el umbral en 0 siempre se usa un hilo, aunque la entrada esté vacía', async () => {
    const { compute, created } = make(0);

    const rows = await compute('standings', { players: [], history: [] });

    expect(rows).toEqual([]);
    expect(created).toHaveLength(1);
  });

  it('registra dónde se calculó cada reporte', async () => {
    const spy = vi.spyOn(logger, 'debug');
    const { compute } = make(ROWS + 1);

    await compute('standings', STANDINGS_SAMPLE);

    expect(spy).toHaveBeenCalledWith({ task: 'standings', rows: ROWS }, 'Reporte calculado en línea');
  });

  it('el pool se crea una sola vez y se reutiliza', async () => {
    const { compute, created } = make(0);

    await compute('standings', STANDINGS_SAMPLE);
    await compute('elo', TASK_SAMPLES.elo);

    expect(created).toHaveLength(1);
  });

  it('cerrar el pool es seguro y el siguiente cálculo crea uno nuevo', async () => {
    const { compute, close, created } = make(0);
    await compute('standings', STANDINGS_SAMPLE);

    await close();
    await close();
    const again = await compute('standings', STANDINGS_SAMPLE);

    expect(again).toHaveLength(6);
    expect(created).toHaveLength(2);
  });

  it('si el hilo excede el tiempo máximo responde 503 REPORT_TIMEOUT con Retry-After', async () => {
    const stub: ReportPool = {
      run: () => Promise.reject(new ReportTimeoutError('standings', 10_000)),
      close: () => Promise.resolve(),
    };
    const { compute } = make(0, () => stub);

    const failure = await compute('standings', STANDINGS_SAMPLE).catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(AppError);
    expect(failure).toMatchObject({ statusCode: 503, code: 'REPORT_TIMEOUT', headers: { 'Retry-After': '5' } });
  });

  it('cualquier otro fallo del hilo se propaga sin convertirse en 503', async () => {
    const boom = new Error('falla del pool');
    const stub: ReportPool = { run: () => Promise.reject(boom), close: () => Promise.resolve() };
    const { compute } = make(0, () => stub);

    await expect(compute('standings', STANDINGS_SAMPLE)).rejects.toBe(boom);
  });
});
