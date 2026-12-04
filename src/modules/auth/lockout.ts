import { createHash } from 'node:crypto';
import { env } from '../../config/env.js';
import { createFailureTracker } from '../../domain/security/failure-tracker.js';
import { getRedis, redisFailureStore, warnRedisFailure } from '../../lib/redis.js';
import { createSharedFailureTracker } from '../../lib/shared-failure-tracker.js';

// Reglas del bloqueo por intentos fallidos, compartidas por las cuentas reales
export const MAX_FAILED_ATTEMPTS = 5;
export const LOCK_MINUTES = 15;

const LOCK_MS = LOCK_MINUTES * 60 * 1000;

// Tope de correos distintos que se recuerdan a la vez: quien invente correos no agota la memoria
const UNKNOWN_EMAIL_CAPACITY = 10_000;

// Con un solo proceso basta su memoria; con varios, los intentos se reparten y hay que sumarlos en Redis
const redis = env.WEB_CONCURRENCY > 1 ? getRedis() : null;

// Los correos inexistentes se bloquean igual que los reales para que la respuesta no delate qué
// cuentas existen. La clave es el correo normalizado, sin importar la IP.
export const unknownEmailFailures = createSharedFailureTracker({
  store: redis ? redisFailureStore(redis) : null,
  local: createFailureTracker({ maxFailures: MAX_FAILED_ATTEMPTS, lockMs: LOCK_MS, capacity: UNKNOWN_EMAIL_CAPACITY }),
  maxFailures: MAX_FAILED_ATTEMPTS,
  lockMs: LOCK_MS,
  // Redis no guarda el correo, solo su resumen
  keyOf: (email) => createHash('sha256').update(email).digest('hex'),
  onError: warnRedisFailure,
});
