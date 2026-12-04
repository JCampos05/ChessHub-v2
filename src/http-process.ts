import { createApp } from './app.js';
import { env } from './config/env.js';
import { logger } from './lib/logger.js';
import { prisma } from './lib/prisma.js';
import { closeRedis } from './lib/redis.js';
import { closeReportPool } from './modules/reporting/report.compute.js';
import { startWorkers, stopWorkers } from './worker-runtime.js';

// Proceso que atiende HTTP: se inicia al importar este módulo
const app = createApp();
const server = app.listen(env.PORT, () => {
  logger.info({ port: env.PORT, env: env.NODE_ENV }, 'Servidor escuchando');
});

// Consumidores integrados: con WORKER_ENABLED=false otro proceso (pnpm worker) atiende las colas
if (env.WORKER_ENABLED) await startWorkers();

let closing = false;

// Cierre ordenado: deja de aceptar peticiones, termina las activas, detiene los trabajadores y cierra Redis y Prisma
async function shutdown(signal: string): Promise<void> {
  if (closing) return;
  closing = true;
  logger.info({ signal }, 'Cerrando el servidor');

  const forced = setTimeout(() => {
    logger.error('Cierre forzado por tiempo de espera');
    process.exit(1);
  }, 10_000);
  forced.unref();

  server.close(async () => {
    await stopWorkers();
    await closeReportPool();
    await closeRedis();
    await prisma.$disconnect();
    process.exit(0);
  });
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
