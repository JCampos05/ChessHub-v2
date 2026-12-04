import cluster from 'node:cluster';
import { env } from './config/env.js';

// Con WEB_CONCURRENCY mayor que 1 el proceso principal solo reparte y vigila; las importaciones son
// diferidas para que no abra conexiones a la base ni a Redis
if (env.WEB_CONCURRENCY > 1 && cluster.isPrimary) {
  const { startPrimary } = await import('./primary.js');
  startPrimary();
} else {
  await import('./http-process.js');
}
