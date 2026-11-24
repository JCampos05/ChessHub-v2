import { afterEach, describe, expect, it, vi } from 'vitest';
import { ReportTimeoutError, WorkerPool, WorkerTaskError, type WorkerPoolOptions } from '../../src/lib/worker-pool.js';

// Hilos reales: el hilo de prueba está en TypeScript, así que esta prueba también comprueba que el cargador de tsx
// funciona dentro de un hilo bajo Vitest (el mismo mecanismo que usa el pool en desarrollo)
const FIXTURE = new URL('../fixtures/echo.worker.ts', import.meta.url);
const TSX = ['--import', 'tsx'];

interface SleepResult {
  label: number;
  threadId: number;
  start: number;
  end: number;
}

describe('pool de Worker Threads (RNF02 del plan)', () => {
  let pool: WorkerPool | undefined;

  const makePool = (options: Partial<WorkerPoolOptions> = {}) => {
    pool = new WorkerPool({ file: FIXTURE, execArgv: TSX, size: 2, timeoutMs: 10_000, ...options });
    return pool;
  };

  afterEach(async () => {
    await pool?.close();
    pool = undefined;
  });

  it('ejecuta una tarea en un hilo y devuelve el resultado, copiando fechas y estructuras', async () => {
    const payload = { fecha: new Date('2026-11-23T10:00:00.000Z'), lista: [1, 2, { a: 'b' }], nulo: null };

    const result = await makePool().run('echo', payload);

    expect(result).toEqual(payload);
  });

  it('crea los hilos cuando hacen falta: una tarea, un hilo', async () => {
    const p = makePool({ size: 2 });
    expect(p.stats().workers).toBe(0);

    await p.run('echo', 1);

    expect(p.stats()).toEqual({ workers: 1, busy: 0, queued: 0 });
  });

  it('con más trabajos que hilos todos terminan, en orden de llegada y sin pasar del máximo simultáneo', async () => {
    const p = makePool({ size: 2 });

    const results = await Promise.all(
      Array.from({ length: 6 }, (_, label) => p.run<SleepResult>('sleep', { ms: 150, label })),
    );

    expect(results.map((r) => r.label)).toEqual([0, 1, 2, 3, 4, 5]);
    // Barrido de intervalos: a la misma marca de tiempo, primero terminan y después empiezan
    const events = results
      .flatMap((r) => [{ at: r.start, delta: 1 }, { at: r.end, delta: -1 }])
      .sort((a, b) => a.at - b.at || a.delta - b.delta);
    let running = 0;
    let peak = 0;
    for (const event of events) {
      running += event.delta;
      peak = Math.max(peak, running);
    }
    expect(peak).toBeLessThanOrEqual(2);
    expect(new Set(results.map((r) => r.threadId)).size).toBeLessThanOrEqual(2);
    expect(p.stats().workers).toBeLessThanOrEqual(2);
    // Los dos primeros en empezar son los dos primeros en llegar
    const firstStarted = [...results].sort((a, b) => a.start - b.start).slice(0, 2).map((r) => r.label).sort();
    expect(firstStarted).toEqual([0, 1]);
  });

  it('un trabajo que excede el tiempo máximo falla, el hilo se reemplaza y el siguiente funciona', async () => {
    const p = makePool({ size: 1, timeoutMs: 300 });
    const started = Date.now();

    // El hilo queda ocupado sin ceder el control: solo terminarlo lo detiene
    const failure = p.run('spin', { ms: 30_000 });
    await expect(failure).rejects.toBeInstanceOf(ReportTimeoutError);
    await expect(failure).rejects.toMatchObject({ task: 'spin', timeoutMs: 300 });
    expect(Date.now() - started).toBeLessThan(20_000);

    await expect(p.run('echo', 'sigue')).resolves.toBe('sigue');
    expect(p.stats().workers).toBe(1);
  });

  it('el tiempo máximo no cuenta el arranque del hilo', async () => {
    const p = makePool({ size: 1, timeoutMs: 100 });

    // Arrancar un hilo con tsx tarda más de 100 ms; la tarea en sí es instantánea
    await expect(p.run('echo', 'rápido')).resolves.toBe('rápido');
  });

  it('un error lanzado dentro del hilo rechaza la tarea con su nombre y no descarta el hilo', async () => {
    const p = makePool({ size: 1 });
    const firstThread = await p.run<number>('threadId', null);

    const failure = p.run('fail', null);

    await expect(failure).rejects.toBeInstanceOf(WorkerTaskError);
    await expect(failure).rejects.toMatchObject({ remoteName: 'TypeError', message: 'falla dentro del hilo' });
    expect(await p.run<number>('threadId', null)).toBe(firstThread);
  });

  it('una tarea desconocida es un fallo de la tarea, no del pool', async () => {
    const p = makePool({ size: 1 });

    await expect(p.run('nada', null)).rejects.toMatchObject({
      name: 'WorkerTaskError',
      remoteName: 'UnknownTaskError',
      message: 'Tarea desconocida: nada',
    });
    await expect(p.run('echo', 1)).resolves.toBe(1);
  });

  it('un hilo que muere rechaza la tarea en curso y se reemplaza', async () => {
    const p = makePool({ size: 1 });

    await expect(p.run('crash', null)).rejects.toThrow(/terminó inesperadamente/);

    await expect(p.run('echo', 'revivió')).resolves.toBe('revivió');
  });

  it('un dato que no se puede copiar entre hilos rechaza la tarea y el pool sigue sano', async () => {
    const p = makePool({ size: 1 });

    await expect(p.run('echo', { funcion: () => 1 })).rejects.toThrow();

    await expect(p.run('echo', 'sano')).resolves.toBe('sano');
  });

  it('un resultado que no se puede copiar de vuelta se informa como fallo de la tarea', async () => {
    const p = makePool({ size: 1 });

    await expect(p.run('noClonable', null)).rejects.toMatchObject({ name: 'WorkerTaskError', remoteName: 'DataCloneError' });

    await expect(p.run('echo', 'sano')).resolves.toBe('sano');
  });

  it('un archivo de hilo inexistente rechaza todo lo pendiente en lugar de crear hilos rotos sin fin', async () => {
    const p = makePool({ file: new URL('../fixtures/no-existe.worker.ts', import.meta.url), size: 1 });

    await Promise.all([expect(p.run('echo', 1)).rejects.toThrow(), expect(p.run('echo', 2)).rejects.toThrow()]);

    expect(p.stats()).toEqual({ workers: 0, busy: 0, queued: 0 });
    await expect(p.run('echo', 3)).rejects.toThrow();
  });

  it('un hilo que no avisa a tiempo que está listo se descarta', async () => {
    const p = makePool({ size: 1, startTimeoutMs: 1 });

    await expect(p.run('echo', 1)).rejects.toThrow(/no arrancó a tiempo/);

    expect(p.stats().workers).toBe(0);
  });

  it('cerrar rechaza lo que está en curso y lo que espera, termina los hilos y rechaza lo nuevo', async () => {
    const p = makePool({ size: 1 });
    const running = p.run('spin', { ms: 30_000 });
    const waiting = p.run('echo', 1);
    const bothRejected = Promise.all([expect(running).rejects.toThrow(/se cerró/), expect(waiting).rejects.toThrow(/se cerró/)]);
    await vi.waitFor(() => expect(p.stats().busy).toBe(1), { timeout: 20_000 });

    await p.close();
    await bothRejected;

    expect(p.stats()).toEqual({ workers: 0, busy: 0, queued: 0 });
    await expect(p.run('echo', 2)).rejects.toThrow(/cerrado/);
    await expect(p.close()).resolves.toBeUndefined();
  });

  it('exige al menos un hilo entero y un tiempo máximo positivo', () => {
    for (const size of [0, -1, 1.5, Number.NaN]) {
      expect(() => new WorkerPool({ file: FIXTURE, size, timeoutMs: 1000 })).toThrow(RangeError);
    }
    for (const timeoutMs of [0, -5, Number.NaN]) {
      expect(() => new WorkerPool({ file: FIXTURE, size: 1, timeoutMs })).toThrow(RangeError);
    }
  });
});
