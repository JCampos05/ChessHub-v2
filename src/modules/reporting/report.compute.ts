import { env } from '../../config/env.js';
import { logger } from '../../lib/logger.js';
import { workerEntry } from '../../lib/worker-path.js';
import { ReportTimeoutError, WorkerPool } from '../../lib/worker-pool.js';
import { reportTimeout } from '../../shared/errors.js';
import { inputRows, runInline, type ReportTaskMap, type ReportTaskName } from './report.tasks.js';

// Lo único que el decisor necesita del pool: ejecutar y cerrar
export type ReportPool = Pick<WorkerPool, 'run' | 'close'>;

export interface ReportComputeOptions {
  // Con menos filas de entrada que este número se calcula en línea; con 0 siempre se usa un hilo
  inlineMaxRows: number;
  createPool: () => ReportPool;
}

export function createReportPool(options: { size: number; timeoutMs: number }): WorkerPool {
  const entry = workerEntry(import.meta.url, 'report.worker');
  return new WorkerPool({ file: entry.file, execArgv: entry.execArgv, ...options });
}

// Decide dónde se calcula un reporte: en línea si es pequeño (el hilo cuesta más que el cálculo) o en un hilo si no.
// El pool se crea la primera vez que hace falta
export function createReportCompute({ inlineMaxRows, createPool }: ReportComputeOptions) {
  let pool: ReportPool | undefined;

  async function compute<K extends ReportTaskName>(
    task: K,
    input: ReportTaskMap[K]['input'],
  ): Promise<ReportTaskMap[K]['output']> {
    const rows = inputRows(task, input);
    if (rows < inlineMaxRows) {
      logger.debug({ task, rows }, 'Reporte calculado en línea');
      return runInline(task, input);
    }

    pool ??= createPool();
    try {
      const output = await pool.run<ReportTaskMap[K]['output']>(task, input);
      logger.debug({ task, rows }, 'Reporte calculado en hilo');
      return output;
    } catch (error) {
      if (error instanceof ReportTimeoutError) {
        logger.warn({ task, rows, timeoutMs: error.timeoutMs }, 'El reporte superó el tiempo máximo');
        throw reportTimeout();
      }
      throw error;
    }
  }

  async function close(): Promise<void> {
    const current = pool;
    pool = undefined;
    await current?.close();
  }

  return { compute, close };
}

const defaults = createReportCompute({
  inlineMaxRows: env.REPORT_INLINE_MAX_ROWS,
  createPool: () => createReportPool({ size: env.REPORT_WORKERS, timeoutMs: env.REPORT_TIMEOUT_MS }),
});

export const computeReport = defaults.compute;
// Se llama en el apagado ordenado del servidor
export const closeReportPool = defaults.close;
