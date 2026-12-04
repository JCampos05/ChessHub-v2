import type { FailureTracker, LockStatus } from '../domain/security/failure-tracker.js';

// Operaciones mínimas sobre un almacén común a todos los procesos (las implementa lib/redis.ts)
export interface FailureStore {
  // Milisegundos que le quedan a la clave; 0 o menos si no existe
  remainingMs(key: string): Promise<number>;
  // Suma uno y renueva el vencimiento; devuelve el total
  increment(key: string, ttlMs: number): Promise<number>;
  // Crea la clave solo si no existe: un bloqueo vigente no se alarga
  create(key: string, ttlMs: number): Promise<void>;
  remove(...keys: string[]): Promise<void>;
}

export interface SharedFailureTracker {
  isLocked(key: string): Promise<LockStatus>;
  recordFailure(key: string): Promise<LockStatus>;
  reset(key: string): Promise<void>;
}

export interface SharedFailureTrackerOptions {
  // null cuando basta la memoria del proceso
  store: FailureStore | null;
  // Contador del proceso: se usa sin almacén común y cuando este falla
  local: FailureTracker;
  maxFailures: number;
  lockMs: number;
  // Convierte la clave original (un correo) en una que se pueda guardar
  keyOf: (key: string) => string;
  onError?: (error: unknown) => void;
}

const UNLOCKED: LockStatus = { locked: false };

const lockedFor = (ms: number): LockStatus => ({ locked: true, retryAfterSeconds: Math.ceil(ms / 1000) });

export function createSharedFailureTracker(options: SharedFailureTrackerOptions): SharedFailureTracker {
  const { store, local, maxFailures, lockMs, keyOf, onError } = options;
  const failuresKey = (key: string) => `auth:fail:${keyOf(key)}`;
  const lockKey = (key: string) => `auth:lock:${keyOf(key)}`;

  async function withStore<T>(shared: (target: FailureStore) => Promise<T>, fallback: () => T): Promise<T> {
    if (!store) return fallback();
    try {
      return await shared(store);
    } catch (error) {
      onError?.(error);
      return fallback();
    }
  }

  const status = async (target: FailureStore, key: string): Promise<LockStatus> => {
    const remaining = await target.remainingMs(lockKey(key));
    return remaining > 0 ? lockedFor(remaining) : UNLOCKED;
  };

  return {
    isLocked(key) {
      return withStore(
        (target) => status(target, key),
        () => local.isLocked(key),
      );
    },

    recordFailure(key) {
      return withStore(
        async (target) => {
          const current = await status(target, key);
          if (current.locked) return current;
          if ((await target.increment(failuresKey(key), lockMs)) < maxFailures) return UNLOCKED;
          await target.create(lockKey(key), lockMs);
          await target.remove(failuresKey(key));
          return lockedFor(lockMs);
        },
        () => local.recordFailure(key),
      );
    },

    reset(key) {
      local.reset(key);
      return withStore(
        (target) => target.remove(failuresKey(key), lockKey(key)),
        () => undefined,
      );
    },
  };
}
