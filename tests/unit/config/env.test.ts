import { describe, expect, it } from 'vitest';
import { parseEnv } from '../../../src/config/env.js';

const base = {
  DATABASE_URL: 'postgresql://chesshub:chesshub@localhost:5432/chesshub_dev',
  JWT_SECRET: 'apoco-si-clave-super-hiper-duper-hiper-secreta',
};

describe('parseEnv (C-40)', () => {
  it('aplica valores por omisión cuando solo están las variables obligatorias', () => {
    const env = parseEnv(base);

    expect(env.NODE_ENV).toBe('development');
    expect(env.PORT).toBe(3000);
    expect(env.JWT_ACCESS_TTL_SECONDS).toBe(900);
    expect(env.REFRESH_TTL_DAYS).toBe(7);
    expect(env.BCRYPT_COST).toBe(12);
    expect(env.CORS_ORIGINS).toEqual([]);
    expect(env.LOG_LEVEL).toBe('info');
    expect(env.STORAGE_DIR).toBe('./storage');
  });

  it('convierte números y lista de orígenes CORS', () => {
    const env = parseEnv({
      ...base,
      PORT: '4000',
      CORS_ORIGINS: 'http://a.com, http://b.com ,',
    });

    expect(env.PORT).toBe(4000);
    expect(env.CORS_ORIGINS).toEqual(['http://a.com', 'http://b.com']);
  });

  it('Redis es opcional y la caché tiene valores por omisión', () => {
    const env = parseEnv(base);

    expect(env.REDIS_URL).toBeUndefined();
    expect(env.CACHE_TTL_SECONDS).toBe(60);
    expect(env.CACHE_LRU_CAPACITY).toBe(500);
  });

  it('acepta URL de Redis y ajustes de caché', () => {
    const env = parseEnv({
      ...base,
      REDIS_URL: 'redis://localhost:6379',
      CACHE_TTL_SECONDS: '120',
      CACHE_LRU_CAPACITY: '2000',
    });

    expect(env.REDIS_URL).toBe('redis://localhost:6379');
    expect(env.CACHE_TTL_SECONDS).toBe(120);
    expect(env.CACHE_LRU_CAPACITY).toBe(2000);
    expect(parseEnv({ ...base, REDIS_URL: 'rediss://host:6380' }).REDIS_URL).toBe('rediss://host:6380');
  });

  it.each([
    ['REDIS_URL', 'http://localhost:6379'],
    ['REDIS_URL', 'localhost:6379'],
    ['CACHE_TTL_SECONDS', '0'],
    ['CACHE_TTL_SECONDS', '99999'],
    ['CACHE_LRU_CAPACITY', '5'],
  ])('rechaza %s con valor inválido (%s)', (name, value) => {
    expect(() => parseEnv({ ...base, [name]: value })).toThrow(name);
  });

  describe('cola de notificaciones (RNF06)', () => {
    it('[RNF06] aplica valores por omisión: trabajador integrado, 5 intentos, 1 s de espera y sin correo', () => {
      const env = parseEnv(base);

      expect(env.WORKER_ENABLED).toBe(true);
      expect(env.NOTIFICATION_ATTEMPTS).toBe(5);
      expect(env.NOTIFICATION_BACKOFF_MS).toBe(1000);
      expect(env.MAIL_ENABLED).toBe(false);
    });

    it('[RNF06] convierte textos a booleanos y números', () => {
      const env = parseEnv({
        ...base,
        WORKER_ENABLED: 'false',
        NOTIFICATION_ATTEMPTS: '3',
        NOTIFICATION_BACKOFF_MS: '250',
        MAIL_ENABLED: 'true',
      });

      expect(env.WORKER_ENABLED).toBe(false);
      expect(env.NOTIFICATION_ATTEMPTS).toBe(3);
      expect(env.NOTIFICATION_BACKOFF_MS).toBe(250);
      expect(env.MAIL_ENABLED).toBe(true);
    });

    it('[RNF06] los límites de intentos y espera son inclusivos', () => {
      expect(parseEnv({ ...base, NOTIFICATION_ATTEMPTS: '1' }).NOTIFICATION_ATTEMPTS).toBe(1);
      expect(parseEnv({ ...base, NOTIFICATION_ATTEMPTS: '20' }).NOTIFICATION_ATTEMPTS).toBe(20);
      expect(parseEnv({ ...base, NOTIFICATION_BACKOFF_MS: '1' }).NOTIFICATION_BACKOFF_MS).toBe(1);
      expect(parseEnv({ ...base, NOTIFICATION_BACKOFF_MS: '60000' }).NOTIFICATION_BACKOFF_MS).toBe(60_000);
    });

    it.each([
      ['NOTIFICATION_ATTEMPTS', '0'],
      ['NOTIFICATION_ATTEMPTS', '21'],
      ['NOTIFICATION_ATTEMPTS', '2.5'],
      ['NOTIFICATION_BACKOFF_MS', '0'],
      ['NOTIFICATION_BACKOFF_MS', '-5'],
      ['NOTIFICATION_BACKOFF_MS', '60001'],
      ['NOTIFICATION_BACKOFF_MS', 'rapido'],
      ['WORKER_ENABLED', 'si'],
      ['WORKER_ENABLED', '1'],
      ['MAIL_ENABLED', 'yes'],
    ])('[RNF06] rechaza %s con valor inválido (%s)', (name, value) => {
      expect(() => parseEnv({ ...base, [name]: value })).toThrow(name);
    });
  });

  describe('eventos de dominio (RF24)', () => {
    it('[RF24] aplica valores por omisión: 5 intentos, 1 s de espera, barrido cada 30 s con lote de 100', () => {
      const env = parseEnv(base);

      expect(env.EVENT_ATTEMPTS).toBe(5);
      expect(env.EVENT_BACKOFF_MS).toBe(1000);
      expect(env.EVENT_SWEEP_INTERVAL_MS).toBe(30_000);
      expect(env.EVENT_SWEEP_MIN_AGE_MS).toBe(15_000);
      expect(env.EVENT_SWEEP_BATCH).toBe(100);
    });

    it('[RF24] convierte textos a números', () => {
      const env = parseEnv({
        ...base,
        EVENT_ATTEMPTS: '3',
        EVENT_BACKOFF_MS: '250',
        EVENT_SWEEP_INTERVAL_MS: '60000',
        EVENT_SWEEP_MIN_AGE_MS: '0',
        EVENT_SWEEP_BATCH: '500',
      });

      expect(env.EVENT_ATTEMPTS).toBe(3);
      expect(env.EVENT_BACKOFF_MS).toBe(250);
      expect(env.EVENT_SWEEP_INTERVAL_MS).toBe(60_000);
      expect(env.EVENT_SWEEP_MIN_AGE_MS).toBe(0);
      expect(env.EVENT_SWEEP_BATCH).toBe(500);
    });

    it('[RF24] los límites son inclusivos', () => {
      expect(parseEnv({ ...base, EVENT_ATTEMPTS: '1' }).EVENT_ATTEMPTS).toBe(1);
      expect(parseEnv({ ...base, EVENT_ATTEMPTS: '20' }).EVENT_ATTEMPTS).toBe(20);
      expect(parseEnv({ ...base, EVENT_BACKOFF_MS: '60000' }).EVENT_BACKOFF_MS).toBe(60_000);
      expect(parseEnv({ ...base, EVENT_SWEEP_INTERVAL_MS: '10' }).EVENT_SWEEP_INTERVAL_MS).toBe(10);
      expect(parseEnv({ ...base, EVENT_SWEEP_BATCH: '1000' }).EVENT_SWEEP_BATCH).toBe(1000);
    });

    it.each([
      ['EVENT_ATTEMPTS', '0'],
      ['EVENT_ATTEMPTS', '21'],
      ['EVENT_ATTEMPTS', '2.5'],
      ['EVENT_BACKOFF_MS', '0'],
      ['EVENT_BACKOFF_MS', '-5'],
      ['EVENT_BACKOFF_MS', '60001'],
      ['EVENT_SWEEP_INTERVAL_MS', '9'],
      ['EVENT_SWEEP_INTERVAL_MS', 'seguido'],
      ['EVENT_SWEEP_MIN_AGE_MS', '-1'],
      ['EVENT_SWEEP_BATCH', '0'],
      ['EVENT_SWEEP_BATCH', '1001'],
    ])('[RF24] rechaza %s con valor inválido (%s)', (name, value) => {
      expect(() => parseEnv({ ...base, [name]: value })).toThrow(name);
    });
  });

  describe('reportes y Worker Threads (RNF02 del plan)', () => {
    it('[RNF02] aplica valores por omisión: 2 hilos, 10 s de tiempo máximo y umbral de 2000 filas', () => {
      const env = parseEnv(base);

      expect(env.REPORT_WORKERS).toBe(2);
      expect(env.REPORT_TIMEOUT_MS).toBe(10_000);
      expect(env.REPORT_INLINE_MAX_ROWS).toBe(2000);
    });

    it('[RNF02] convierte textos a números', () => {
      const env = parseEnv({ ...base, REPORT_WORKERS: '4', REPORT_TIMEOUT_MS: '30000', REPORT_INLINE_MAX_ROWS: '500' });

      expect(env.REPORT_WORKERS).toBe(4);
      expect(env.REPORT_TIMEOUT_MS).toBe(30_000);
      expect(env.REPORT_INLINE_MAX_ROWS).toBe(500);
    });

    it('[RNF02] los límites son inclusivos y el umbral 0 fuerza el hilo siempre', () => {
      expect(parseEnv({ ...base, REPORT_WORKERS: '1' }).REPORT_WORKERS).toBe(1);
      expect(parseEnv({ ...base, REPORT_WORKERS: '8' }).REPORT_WORKERS).toBe(8);
      expect(parseEnv({ ...base, REPORT_TIMEOUT_MS: '100' }).REPORT_TIMEOUT_MS).toBe(100);
      expect(parseEnv({ ...base, REPORT_TIMEOUT_MS: '120000' }).REPORT_TIMEOUT_MS).toBe(120_000);
      expect(parseEnv({ ...base, REPORT_INLINE_MAX_ROWS: '0' }).REPORT_INLINE_MAX_ROWS).toBe(0);
      expect(parseEnv({ ...base, REPORT_INLINE_MAX_ROWS: '1000000' }).REPORT_INLINE_MAX_ROWS).toBe(1_000_000);
    });

    it.each([
      ['REPORT_WORKERS', '0'],
      ['REPORT_WORKERS', '9'],
      ['REPORT_WORKERS', '1.5'],
      ['REPORT_WORKERS', 'varios'],
      ['REPORT_TIMEOUT_MS', '99'],
      ['REPORT_TIMEOUT_MS', '120001'],
      ['REPORT_TIMEOUT_MS', 'lento'],
      ['REPORT_INLINE_MAX_ROWS', '-1'],
      ['REPORT_INLINE_MAX_ROWS', '1000001'],
      ['REPORT_INLINE_MAX_ROWS', '2.5'],
    ])('[RNF02] rechaza %s con valor inválido (%s)', (name, value) => {
      expect(() => parseEnv({ ...base, [name]: value })).toThrow(name);
    });
  });

  describe('límites de peticiones y pool (RNF14-plan, C-34)', () => {
    it('[RNF14-plan] aplica valores por omisión: 120 en total, 10 en acceso y 10 conexiones', () => {
      const env = parseEnv(base);

      expect(env.RATE_LIMIT_GLOBAL_PER_MINUTE).toBe(120);
      expect(env.RATE_LIMIT_AUTH_PER_MINUTE).toBe(10);
      expect(env.DB_POOL_MAX).toBe(10);
    });

    it('[RNF14-plan] admite valores mayores y los límites del pool son inclusivos', () => {
      const env = parseEnv({ ...base, RATE_LIMIT_GLOBAL_PER_MINUTE: '1000000', RATE_LIMIT_AUTH_PER_MINUTE: '500', DB_POOL_MAX: '30' });

      expect(env.RATE_LIMIT_GLOBAL_PER_MINUTE).toBe(1_000_000);
      expect(env.RATE_LIMIT_AUTH_PER_MINUTE).toBe(500);
      expect(env.DB_POOL_MAX).toBe(30);
      expect(parseEnv({ ...base, DB_POOL_MAX: '1' }).DB_POOL_MAX).toBe(1);
      expect(parseEnv({ ...base, DB_POOL_MAX: '90' }).DB_POOL_MAX).toBe(90);
    });

    it.each([
      ['RATE_LIMIT_GLOBAL_PER_MINUTE', '0'],
      ['RATE_LIMIT_GLOBAL_PER_MINUTE', '-1'],
      ['RATE_LIMIT_GLOBAL_PER_MINUTE', '1.5'],
      ['RATE_LIMIT_GLOBAL_PER_MINUTE', 'sin-limite'],
      ['RATE_LIMIT_AUTH_PER_MINUTE', '0'],
      ['RATE_LIMIT_AUTH_PER_MINUTE', 'muchas'],
      ['DB_POOL_MAX', '0'],
      ['DB_POOL_MAX', '91'],
      ['DB_POOL_MAX', '2.5'],
    ])('[RNF14-plan] rechaza %s con valor inválido (%s)', (name, value) => {
      expect(() => parseEnv({ ...base, [name]: value })).toThrow(name);
    });
  });

  describe('varios procesos (RNF15-plan, C-34)', () => {
    const varios = { ...base, WEB_CONCURRENCY: '4', REDIS_URL: 'redis://localhost:6379' };

    it('[RNF15-plan] por omisión hay un solo proceso y no exige Redis', () => {
      expect(parseEnv(base).WEB_CONCURRENCY).toBe(1);
    });

    it('[RNF15-plan] admite varios procesos con Redis y conexiones dentro del tope', () => {
      expect(parseEnv({ ...varios, DB_POOL_MAX: '22' }).WEB_CONCURRENCY).toBe(4);
    });

    it.each(['0', '17', '1.5', 'auto'])('[RNF15-plan] rechaza WEB_CONCURRENCY=%s', (value) => {
      expect(() => parseEnv({ ...varios, WEB_CONCURRENCY: value })).toThrow('WEB_CONCURRENCY');
    });

    it('[RNF15-plan] exige Redis con más de un proceso', () => {
      expect(() => parseEnv({ ...base, WEB_CONCURRENCY: '2' })).toThrow('REDIS_URL');
    });

    it('[RNF15-plan] rechaza más de 90 conexiones entre todos los procesos', () => {
      expect(() => parseEnv({ ...varios, DB_POOL_MAX: '23' })).toThrow('DB_POOL_MAX');
    });

    it.each(['RATE_LIMIT_GLOBAL_PER_MINUTE', 'RATE_LIMIT_AUTH_PER_MINUTE'])(
      '[RNF15-plan] rechaza %s menor que el número de procesos',
      (name) => {
        expect(() => parseEnv({ ...varios, [name]: '3' })).toThrow(name);
      },
    );
  });

  it('trata las variables vacías como no definidas', () => {
    const env = parseEnv({ ...base, SMTP_USER: '', PORT: '' });

    expect(env.SMTP_USER).toBeUndefined();
    expect(env.PORT).toBe(3000);
  });

  it('falla si falta DATABASE_URL o JWT_SECRET y lista ambos problemas', () => {
    expect(() => parseEnv({})).toThrowError(/DATABASE_URL[\s\S]*JWT_SECRET/);
  });

  it('rechaza un JWT_SECRET de menos de 32 caracteres', () => {
    expect(() => parseEnv({ ...base, JWT_SECRET: 'corto' })).toThrowError(/JWT_SECRET/);
  });

  it('rechaza una DATABASE_URL que no es de PostgreSQL', () => {
    expect(() => parseEnv({ ...base, DATABASE_URL: 'mysql://x/y' })).toThrowError(/DATABASE_URL/);
  });

  it('rechaza un puerto fuera de rango', () => {
    expect(() => parseEnv({ ...base, PORT: '70000' })).toThrowError(/PORT/);
  });

  describe('BCRYPT_COST', () => {
    it('no permite menos de 12 fuera de NODE_ENV=test', () => {
      expect(() => parseEnv({ ...base, NODE_ENV: 'development', BCRYPT_COST: '4' })).toThrowError(
        /BCRYPT_COST/,
      );
    });

    it('permite 4 en NODE_ENV=test', () => {
      expect(parseEnv({ ...base, NODE_ENV: 'test', BCRYPT_COST: '4' }).BCRYPT_COST).toBe(4);
    });
  });

  describe('producción', () => {
    const prod = { ...base, NODE_ENV: 'production', CORS_ORIGINS: 'https://chesshub.mx' };

    it('acepta una configuración correcta', () => {
      expect(parseEnv(prod).NODE_ENV).toBe('production');
    });

    it("rechaza '*' en CORS_ORIGINS", () => {
      expect(() => parseEnv({ ...prod, CORS_ORIGINS: '*' })).toThrowError(/CORS_ORIGINS/);
    });
  });
});
