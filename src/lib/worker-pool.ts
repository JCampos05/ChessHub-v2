import { Worker } from 'node:worker_threads';
import type { TaskRequest, WorkerMessage } from './worker-protocol.js';

// La tarea superó el tiempo máximo: el hilo se terminó y se reemplazó
export class ReportTimeoutError extends Error {
  constructor(
    public readonly task: string,
    public readonly timeoutMs: number,
  ) {
    super(`La tarea ${task} superó el tiempo máximo de ${timeoutMs} ms`);
    this.name = 'ReportTimeoutError';
  }
}

// La tarea falló dentro del hilo (lanzó un error o no existe); conserva el nombre original del error
export class WorkerTaskError extends Error {
  constructor(
    public readonly remoteName: string,
    message: string,
  ) {
    super(message);
    this.name = 'WorkerTaskError';
  }
}

export interface WorkerPoolOptions {
  file: URL | string;
  size: number;
  // Tiempo máximo de cada tarea, contado desde que el hilo la recibe (no incluye el arranque del hilo)
  timeoutMs: number;
  // Tiempo máximo para que un hilo recién creado avise que está listo
  startTimeoutMs?: number;
  execArgv?: string[];
}

interface Job {
  id: number;
  task: string;
  payload: unknown;
  resolve: (value: unknown) => void;
  reject: (reason: Error) => void;
}

interface Slot {
  worker: Worker;
  ready: boolean;
  job: Job | null;
  taskTimer: NodeJS.Timeout | null;
  bootTimer: NodeJS.Timeout | null;
}

const DEFAULT_START_TIMEOUT_MS = 15_000;

// Un número fijo de hilos que ejecutan una tarea cada uno; el resto espera en una cola FIFO. Los hilos se crean
// cuando hace falta, un hilo que excede el tiempo o muere se reemplaza solo y cerrar el pool los termina todos
export class WorkerPool {
  private readonly slots = new Set<Slot>();
  private readonly queue: Job[] = [];
  private closed = false;
  private nextId = 1;

  constructor(private readonly options: WorkerPoolOptions) {
    if (!Number.isInteger(options.size) || options.size < 1) throw new RangeError('El pool necesita al menos un hilo');
    if (!(options.timeoutMs > 0)) throw new RangeError('El tiempo máximo debe ser positivo');
  }

  run<R>(task: string, payload: unknown): Promise<R> {
    if (this.closed) return Promise.reject(new Error('El pool de hilos está cerrado'));
    return new Promise<R>((resolve, reject) => {
      this.queue.push({ id: this.nextId++, task, payload, resolve: resolve as (value: unknown) => void, reject });
      this.dispatch();
    });
  }

  stats(): { workers: number; busy: number; queued: number } {
    return {
      workers: this.slots.size,
      busy: [...this.slots].filter((slot) => slot.job !== null).length,
      queued: this.queue.length,
    };
  }

  // Rechaza lo pendiente, termina todos los hilos y espera a que acaben. Cerrar dos veces es inofensivo
  async close(): Promise<void> {
    this.closed = true;
    const error = new Error('El pool de hilos se cerró');
    for (const job of this.queue.splice(0)) job.reject(error);

    const ending: Array<Promise<number>> = [];
    for (const slot of [...this.slots]) {
      slot.job?.reject(error);
      ending.push(this.discard(slot));
    }
    await Promise.all(ending);
  }

  private dispatch(): void {
    while (this.queue.length > 0 && !this.closed) {
      const idle = [...this.slots].find((slot) => slot.ready && slot.job === null);
      const job = this.queue[0];
      if (idle && job) {
        this.queue.shift();
        this.assign(idle, job);
        continue;
      }
      // Solo se crea un hilo por cada trabajo que todavía no tiene uno arrancando
      const starting = [...this.slots].filter((slot) => !slot.ready).length;
      if (this.slots.size < this.options.size && starting < this.queue.length) {
        this.spawn();
        continue;
      }
      break;
    }
  }

  private spawn(): void {
    const worker = new Worker(this.options.file, { execArgv: this.options.execArgv ?? [] });
    // Un hilo ocioso no debe impedir que el proceso termine
    worker.unref();
    const slot: Slot = { worker, ready: false, job: null, taskTimer: null, bootTimer: null };
    this.slots.add(slot);

    slot.bootTimer = setTimeout(() => {
      void this.discard(slot);
      this.failQueued(new Error('El hilo de trabajo no arrancó a tiempo'));
    }, this.options.startTimeoutMs ?? DEFAULT_START_TIMEOUT_MS);

    worker.on('message', (message: WorkerMessage) => this.onMessage(slot, message));
    worker.on('error', (error: unknown) => this.onFailure(slot, error instanceof Error ? error : new Error(String(error))));
    worker.on('exit', (code) => this.onFailure(slot, new Error(`El hilo de trabajo terminó inesperadamente (código ${code})`)));
  }

  private assign(slot: Slot, job: Job): void {
    slot.job = job;
    try {
      const request: TaskRequest = { id: job.id, task: job.task, payload: job.payload };
      slot.worker.postMessage(request);
    } catch (error) {
      // Un dato que no se puede copiar entre hilos (una función, por ejemplo) falla aquí sin tocar al hilo
      slot.job = null;
      job.reject(error instanceof Error ? error : new Error(String(error)));
      return;
    }
    slot.taskTimer = setTimeout(() => {
      const timedOut = slot.job;
      void this.discard(slot);
      timedOut?.reject(new ReportTimeoutError(job.task, this.options.timeoutMs));
      this.dispatch();
    }, this.options.timeoutMs);
  }

  private onMessage(slot: Slot, message: WorkerMessage): void {
    if (message.type === 'ready') {
      slot.ready = true;
      if (slot.bootTimer) clearTimeout(slot.bootTimer);
      slot.bootTimer = null;
      this.dispatch();
      return;
    }

    const job = slot.job;
    if (!job || job.id !== message.id) return;
    if (slot.taskTimer) clearTimeout(slot.taskTimer);
    slot.taskTimer = null;
    slot.job = null;

    if (message.ok) job.resolve(message.result);
    else job.reject(new WorkerTaskError(message.error.name, message.error.message));
    this.dispatch();
  }

  // Error o salida inesperada del hilo: lo que hacía falla y el hilo se descarta. Si ni siquiera llegó a estar listo
  // (archivo inexistente, cargador roto) se rechaza también la cola, para no crear hilos rotos sin fin
  private onFailure(slot: Slot, error: Error): void {
    if (!this.slots.has(slot)) return;
    const wasReady = slot.ready;
    const job = slot.job;
    void this.discard(slot);
    job?.reject(error);
    if (!wasReady) this.failQueued(error);
    this.dispatch();
  }

  private failQueued(error: Error): void {
    for (const job of this.queue.splice(0)) job.reject(error);
  }

  // Quita el hilo del pool y lo termina; sus eventos dejan de contar
  private discard(slot: Slot): Promise<number> {
    this.slots.delete(slot);
    if (slot.taskTimer) clearTimeout(slot.taskTimer);
    if (slot.bootTimer) clearTimeout(slot.bootTimer);
    slot.worker.removeAllListeners();
    // Sin oyente de error, un fallo tardío del hilo terminado tumbaría el proceso
    slot.worker.on('error', () => undefined);
    slot.job = null;
    return slot.worker.terminate();
  }
}
