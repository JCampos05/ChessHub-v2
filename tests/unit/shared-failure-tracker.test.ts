import { describe, expect, it } from 'vitest';
import { createFailureTracker } from '../../src/domain/security/failure-tracker.js';
import { createSharedFailureTracker, type FailureStore } from '../../src/lib/shared-failure-tracker.js';

const LOCK_MS = 60_000;

// Almacén en memoria con vencimiento y reloj controlado, en lugar de Redis
function almacenFalso() {
  let ahora = 0;
  const claves = new Map<string, { valor: number; vence: number }>();
  const vigente = (clave: string) => {
    const entrada = claves.get(clave);
    return entrada && entrada.vence > ahora ? entrada : undefined;
  };
  const store: FailureStore = {
    remainingMs: async (clave) => (vigente(clave)?.vence ?? ahora - 2) - ahora,
    increment: async (clave, ttl) => {
      const valor = (vigente(clave)?.valor ?? 0) + 1;
      claves.set(clave, { valor, vence: ahora + ttl });
      return valor;
    },
    create: async (clave, ttl) => {
      if (!vigente(clave)) claves.set(clave, { valor: 1, vence: ahora + ttl });
    },
    remove: async (...nombres) => {
      for (const nombre of nombres) claves.delete(nombre);
    },
  };
  return { store, claves, avanzar: (ms: number) => (ahora += ms) };
}

function proceso(store: FailureStore | null, errores: unknown[] = []) {
  return createSharedFailureTracker({
    store,
    local: createFailureTracker({ maxFailures: 5, lockMs: LOCK_MS, capacity: 10 }),
    maxFailures: 5,
    lockMs: LOCK_MS,
    keyOf: (correo) => `resumen-${correo.length}`,
    onError: (error) => errores.push(error),
  });
}

describe('bloqueo de correos inexistentes entre procesos (RNF14-plan, C-14)', () => {
  it('[RNF15-plan] los fallos repartidos entre dos procesos bloquean al quinto', async () => {
    const { store } = almacenFalso();
    const a = proceso(store);
    const b = proceso(store);

    for (const actual of [a, b, a, b]) expect(await actual.recordFailure('x@y.mx')).toEqual({ locked: false });

    expect(await a.recordFailure('x@y.mx')).toEqual({ locked: true, retryAfterSeconds: 60 });
    expect(await b.isLocked('x@y.mx')).toEqual({ locked: true, retryAfterSeconds: 60 });
  });

  it('[RNF15-plan] un fallo durante el bloqueo no lo alarga y al vencer se empieza de cero', async () => {
    const { store, avanzar } = almacenFalso();
    const actual = proceso(store);
    for (let i = 0; i < 5; i += 1) await actual.recordFailure('x@y.mx');

    avanzar(30_000);
    expect(await actual.recordFailure('x@y.mx')).toEqual({ locked: true, retryAfterSeconds: 30 });

    avanzar(30_000);
    expect(await actual.isLocked('x@y.mx')).toEqual({ locked: false });
    expect(await actual.recordFailure('x@y.mx')).toEqual({ locked: false });
  });

  it('[RNF15-plan] reiniciar borra el contador y el bloqueo comunes', async () => {
    const { store, claves } = almacenFalso();
    const actual = proceso(store);
    for (let i = 0; i < 5; i += 1) await actual.recordFailure('x@y.mx');

    await actual.reset('x@y.mx');

    expect(claves.size).toBe(0);
    expect(await actual.isLocked('x@y.mx')).toEqual({ locked: false });
  });

  it('[C-14] el almacén común no recibe el correo', async () => {
    const { store, claves } = almacenFalso();

    await proceso(store).recordFailure('secreto@correo.mx');

    expect([...claves.keys()].join()).not.toContain('secreto');
  });

  it('[RNF15-plan] si el almacén falla, el proceso sigue contando en su memoria', async () => {
    const caido = () => Promise.reject(new Error('sin conexión'));
    const errores: unknown[] = [];
    const actual = proceso({ remainingMs: caido, increment: caido, create: caido, remove: caido }, errores);

    for (let i = 0; i < 4; i += 1) await actual.recordFailure('x@y.mx');

    expect(await actual.recordFailure('x@y.mx')).toMatchObject({ locked: true });
    expect(errores.length).toBeGreaterThan(0);
    await expect(actual.reset('x@y.mx')).resolves.toBeUndefined();
  });

  it('[RNF15-plan] sin almacén común usa la memoria del proceso', async () => {
    const actual = proceso(null);
    for (let i = 0; i < 5; i += 1) await actual.recordFailure('x@y.mx');

    expect(await actual.isLocked('x@y.mx')).toMatchObject({ locked: true });
  });
});
