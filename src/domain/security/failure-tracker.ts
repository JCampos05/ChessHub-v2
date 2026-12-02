// Contador de fallos de acceso por clave (por ejemplo, un correo)
import { LruCache } from '../cache/lru.js';

export interface FailureTrackerOptions {
  maxFailures: number;
  lockMs: number;
  capacity: number;
  now?: () => number;
}

export type LockStatus = { locked: false } | { locked: true; retryAfterSeconds: number };

interface FailureState {
  failures: number;
  lockedUntil: number | null;
}

export interface FailureTracker {
  isLocked(key: string): LockStatus;
  recordFailure(key: string): LockStatus;
  reset(key: string): void;
}

export function createFailureTracker(options: FailureTrackerOptions): FailureTracker {
  if (!Number.isInteger(options.maxFailures) || options.maxFailures < 1) {
    throw new RangeError('El máximo de fallos debe ser un entero positivo');
  }
  const now = options.now ?? Date.now;
  const { maxFailures, lockMs } = options;
  const states = new LruCache<FailureState>({ capacity: options.capacity, ttlMs: lockMs, now });

  const statusOf = (state: FailureState | undefined): LockStatus => {
    if (!state || state.lockedUntil === null) return { locked: false };
    const remainingMs = state.lockedUntil - now();
    if (remainingMs <= 0) return { locked: false };
    return { locked: true, retryAfterSeconds: Math.ceil(remainingMs / 1000) };
  };

  return {
    isLocked(key) {
      return statusOf(states.get(key));
    },

    recordFailure(key) {
      const current = states.get(key);
      const status = statusOf(current);
      // Un fallo durante el bloqueo no lo alarga: el plazo corre desde el fallo que lo activó
      if (status.locked) return status;

      const failures = (current?.failures ?? 0) + 1;
      if (failures >= maxFailures) {
        // La entrada vence justo cuando termina el bloqueo
        states.set(key, { failures, lockedUntil: now() + lockMs }, lockMs);
        return { locked: true, retryAfterSeconds: Math.ceil(lockMs / 1000) };
      }
      states.set(key, { failures, lockedUntil: null }, lockMs);
      return { locked: false };
    },

    reset(key) {
      states.delete(key);
    },
  };
}
