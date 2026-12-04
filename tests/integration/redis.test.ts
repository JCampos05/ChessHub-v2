import { randomUUID } from 'node:crypto';
import type { Redis } from 'ioredis';
import { afterEach, describe, expect, it, vi } from 'vitest';

const REDIS_URL = process.env['TEST_REDIS_URL'];
// Puerto cerrado: la conexión se rechaza de inmediato
const DEAD_REDIS_URL = 'redis://127.0.0.1:1';

// El cliente lee REDIS_URL al cargar el módulo: se importa de nuevo con el valor que cada prueba necesita
async function loadRedis(url: string) {
  vi.resetModules();
  vi.stubEnv('REDIS_URL', url);
  const redis = await import('../../src/lib/redis.js');
  const cache = await import('../../src/shared/cache.js');
  const logger = (await import('../../src/lib/logger.js')).logger;
  return { ...redis, ...cache, logger };
}

// El cliente no encola órdenes mientras conecta (enableOfflineQueue: false): se espera a que esté listo
async function ready(client: Redis): Promise<void> {
  if (client.status === 'ready') return;
  await new Promise<void>((resolve, reject) => {
    client.once('ready', () => resolve());
    client.once('error', reject);
  });
}

describe('cliente Redis (RNF04, M-3)', () => {
  let close: (() => Promise<void>) | undefined;

  afterEach(async () => {
    await close?.();
    close = undefined;
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  describe('sin Redis configurado', () => {
    it('no crea cliente, informa «disabled» y cerrar no falla', async () => {
      const redis = await loadRedis('');
      close = redis.closeRedis;

      expect(redis.getRedis()).toBeNull();
      expect(await redis.redisHealth.check()).toBe('disabled');
      await expect(redis.closeRedis()).resolves.toBeUndefined();
    });
  });

  describe('con Redis caído', () => {
    it('redisHealth informa «down» sin lanzar y sin colgarse', async () => {
      const redis = await loadRedis(DEAD_REDIS_URL);
      close = redis.closeRedis;
      const started = Date.now();

      await expect(redis.redisHealth.check()).resolves.toBe('down');

      expect(Date.now() - started).toBeLessThan(2_000);
    });

    it('el almacén falla rápido y la caché degrada a memoria sin romper la lectura', async () => {
      const redis = await loadRedis(DEAD_REDIS_URL);
      close = redis.closeRedis;
      const client = redis.getRedis()!;
      const store = redis.redisStore(client);
      const onError = vi.fn();
      const cache = new redis.CacheService({
        primary: store,
        fallback: new redis.MemoryStore({ capacity: 10, ttlSeconds: 60 }),
        ttlSeconds: 60,
        onError,
      });
      const loader = vi.fn().mockResolvedValue({ valor: 1 });

      await expect(store.get('clave')).rejects.toThrow();
      await expect(store.set('clave', 'valor', 10)).rejects.toThrow();
      await expect(store.incr('contador')).rejects.toThrow();
      const first = await cache.getOrLoad('recurso', { a: 1 }, loader);
      const second = await cache.getOrLoad('recurso', { a: 1 }, loader);
      await expect(cache.bump('recurso')).resolves.toBeUndefined();

      expect(first).toEqual({ valor: 1 });
      expect(second).toEqual({ valor: 1 });
      expect(loader).toHaveBeenCalledTimes(1);
      expect(onError).toHaveBeenCalled();
    });

    it('el aviso de fallo se emite una sola vez en la ventana de 30 s', async () => {
      const redis = await loadRedis(DEAD_REDIS_URL);
      close = redis.closeRedis;
      const warn = vi.spyOn(redis.logger, 'warn').mockImplementation(() => undefined);

      redis.warnRedisFailure(new Error('uno'));
      redis.warnRedisFailure(new Error('dos'));

      expect(warn).toHaveBeenCalledTimes(1);
    });

    it('cerrar libera el cliente aunque la conexión nunca se haya establecido', async () => {
      const redis = await loadRedis(DEAD_REDIS_URL);
      const first = redis.getRedis();

      await expect(redis.closeRedis()).resolves.toBeUndefined();

      expect(redis.getRedis()).not.toBe(first);
      close = redis.closeRedis;
    });
  });

  describe.skipIf(!REDIS_URL)('con Redis real', () => {
    const key = () => `prueba:${randomUUID()}`;

    it('getRedis es un singleton y redisHealth informa «up»', async () => {
      const redis = await loadRedis(REDIS_URL!);
      close = redis.closeRedis;

      expect(redis.getRedis()).not.toBeNull();
      expect(redis.getRedis()).toBe(redis.getRedis());
      await ready(redis.getRedis()!);
      expect(await redis.redisHealth.check()).toBe('up');
    });

    it('get devuelve null si no existe; set guarda con vencimiento y get lo devuelve', async () => {
      const redis = await loadRedis(REDIS_URL!);
      close = redis.closeRedis;
      await ready(redis.getRedis()!);
      const store = redis.redisStore(redis.getRedis()!);
      const name = key();

      expect(await store.get(name)).toBeNull();
      await store.set(name, 'valor', 30);

      expect(await store.get(name)).toBe('valor');
      const ttl = await redis.getRedis()!.ttl(name);
      expect(ttl).toBeGreaterThan(0);
      expect(ttl).toBeLessThanOrEqual(30);
      await redis.getRedis()!.del(name);
    });

    it('incr empieza en 1 y suma de uno en uno', async () => {
      const redis = await loadRedis(REDIS_URL!);
      close = redis.closeRedis;
      await ready(redis.getRedis()!);
      const store = redis.redisStore(redis.getRedis()!);
      const name = key();

      expect([await store.incr(name), await store.incr(name), await store.incr(name)]).toEqual([1, 2, 3]);
      await redis.getRedis()!.del(name);
    });

    it('la caché con Redis real sirve la segunda lectura sin llamar al cargador y bump la invalida', async () => {
      const redis = await loadRedis(REDIS_URL!);
      close = redis.closeRedis;
      await ready(redis.getRedis()!);
      const onError = vi.fn();
      const cache = new redis.CacheService({
        primary: redis.redisStore(redis.getRedis()!),
        onError,
        fallback: new redis.MemoryStore({ capacity: 10, ttlSeconds: 60 }),
        ttlSeconds: 30,
      });
      const resource = `recurso-${randomUUID()}`;
      const loader = vi.fn().mockResolvedValueOnce({ n: 1 }).mockResolvedValueOnce({ n: 2 });

      const first = await cache.getOrLoad(resource, { q: 1 }, loader);
      const cached = await cache.getOrLoad(resource, { q: 1 }, loader);
      await cache.bump(resource);
      const reloaded = await cache.getOrLoad(resource, { q: 1 }, loader);

      expect([first, cached, reloaded]).toEqual([{ n: 1 }, { n: 1 }, { n: 2 }]);
      expect(loader).toHaveBeenCalledTimes(2);
      // Con Redis sano no hay degradación: nada llegó al aviso de fallos
      expect(onError).not.toHaveBeenCalled();
    });

    it('[RNF15-plan] el almacén de fallos suma, bloquea sin alargar el plazo y borra', async () => {
      const redis = await loadRedis(REDIS_URL!);
      close = redis.closeRedis;
      await ready(redis.getRedis()!);
      const store = redis.redisFailureStore(redis.getRedis()!);
      const counter = key();
      const lock = key();

      expect(await store.remainingMs(lock)).toBeLessThanOrEqual(0);
      expect([await store.increment(counter, 30_000), await store.increment(counter, 30_000)]).toEqual([1, 2]);
      expect(await store.remainingMs(counter)).toBeGreaterThan(0);

      await store.create(lock, 30_000);
      await store.create(lock, 600_000);
      expect(await store.remainingMs(lock)).toBeLessThanOrEqual(30_000);

      await store.remove(counter, lock);
      expect(await store.remainingMs(lock)).toBeLessThanOrEqual(0);
    });

    it('cerrar deja el cliente anterior sin conexión y la siguiente llamada crea uno nuevo', async () => {
      const redis = await loadRedis(REDIS_URL!);
      const first = redis.getRedis()!;
      await ready(first);

      await redis.closeRedis();

      // quit() resuelve con la respuesta del servidor; el socket termina de cerrarse un instante después
      await vi.waitFor(() => expect(first.status).toBe('end'), { timeout: 2_000 });
      const second = redis.getRedis()!;
      expect(second).not.toBe(first);
      await ready(second);
      expect(await redis.redisHealth.check()).toBe('up');
      close = redis.closeRedis;
    });
  });
});
