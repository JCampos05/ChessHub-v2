import { AsyncLocalStorage } from 'node:async_hooks';

// Datos de la petición en curso que necesitan capas que no reciben `req` (bitácora, eventos)
export interface RequestContext {
  requestId?: string | undefined;
  ip?: string | undefined;
  actorId?: string | undefined;
}

const storage = new AsyncLocalStorage<RequestContext>();

const EMPTY: Readonly<RequestContext> = Object.freeze({});

// Ejecuta `work` con el contexto indicado; todo lo asíncrono que nazca de ahí lo conserva
export function runWithRequestContext<T>(context: RequestContext, work: () => T): T {
  return storage.run(context, work);
}

// Fuera de una petición (scripts, pruebas de servicio) devuelve un contexto vacío en lugar de fallar
export function getRequestContext(): Readonly<RequestContext> {
  return storage.getStore() ?? EMPTY;
}
