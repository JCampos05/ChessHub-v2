import { threadId } from 'node:worker_threads';
import { serveWorkerTasks } from '../../src/lib/worker-thread.js';

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

// Hilo de prueba del pool: tareas que devuelven datos, esperan, ocupan el hilo, fallan o lo matan
serveWorkerTasks({
  echo: (payload) => payload,
  threadId: () => threadId,
  sleep: async (payload) => {
    const { ms, label } = payload as { ms: number; label: number };
    const start = Date.now();
    await sleep(ms);
    return { label, threadId, start, end: Date.now() };
  },
  // Ocupa el hilo sin ceder el control, como un cálculo pesado
  spin: (payload) => {
    const end = Date.now() + (payload as { ms: number }).ms;
    while (Date.now() < end) {
      // ocupado
    }
    return 'listo';
  },
  fail: () => {
    throw new TypeError('falla dentro del hilo');
  },
  // En un hilo, process.exit() termina solo el hilo
  crash: () => process.exit(1),
  // El resultado es una función: no se puede copiar de vuelta al hilo principal
  noClonable: () => () => 1,
});
