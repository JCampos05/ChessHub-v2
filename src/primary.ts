import cluster from 'node:cluster';
import { env } from './config/env.js';
import { superviseProcesses } from './lib/cluster-supervisor.js';
import { logger } from './lib/logger.js';

// Proceso principal: no atiende peticiones, solo crea, reemplaza y apaga a los que sí lo hacen
export function startPrimary(): void {
  logger.info({ processes: env.WEB_CONCURRENCY }, 'Arrancando los procesos del servidor');

  const supervisor = superviseProcesses({
    processes: env.WEB_CONCURRENCY,
    workerEnabled: env.WORKER_ENABLED,
    spawn(extra) {
      const worker = cluster.fork(extra);
      return {
        onExit: (listener) => void worker.once('exit', listener),
        stop: () => void worker.process.kill('SIGTERM'),
        kill: () => void worker.process.kill('SIGKILL'),
      };
    },
    onDone: (code) => process.exit(code),
    log: (message) => logger.warn(message),
  });

  process.on('SIGTERM', () => supervisor.shutdown());
  process.on('SIGINT', () => supervisor.shutdown());
}
