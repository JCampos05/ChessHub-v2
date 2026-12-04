import 'dotenv/config';
import { z } from 'zod';

const NODE_ENVS = ['development', 'test', 'production'] as const;
const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'] as const;

const MIN_BCRYPT_COST = 12;
const MAX_BCRYPT_COST = 15;
const MAX_TOTAL_CONNECTIONS = 90;

// Solo 'true' o 'false': z.coerce.boolean() tomaría cualquier texto no vacío (incluido 'false') como verdadero
const booleanFlag = (fallback: 'true' | 'false') =>
  z
    .enum(['true', 'false'])
    .default(fallback)
    .transform((value) => value === 'true');

const envSchema = z.object({
    NODE_ENV: z.enum(NODE_ENVS).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    DATABASE_URL: z.string()
      .regex(/^postgres(ql)?:\/\//, 'debe ser una URL de PostgreSQL (postgresql://usuario:clave@host:5432/base)'),

    JWT_SECRET: z.string().min(32, 'debe tener al menos 32 caracteres'),
    JWT_ACCESS_TTL_SECONDS: z.coerce.number().int().positive().default(900),
    REFRESH_TTL_DAYS: z.coerce.number().int().positive().default(7),

    BCRYPT_COST: z.coerce.number().int().min(4).max(MAX_BCRYPT_COST).default(MIN_BCRYPT_COST),

    CORS_ORIGINS: z
      .string()
      .default('')
      .transform((value) =>
        value
          .split(',')
          .map((origin) => origin.trim())
          .filter((origin) => origin.length > 0),
      ),

    // Sin REDIS_URL la caché usa solo la memoria del proceso (LRU)
    REDIS_URL: z
      .string()
      .regex(/^rediss?:\/\//, 'debe ser una URL de Redis (redis://host:6379)')
      .optional(),
    CACHE_TTL_SECONDS: z.coerce.number().int().min(1).max(3600).default(60),
    CACHE_LRU_CAPACITY: z.coerce.number().int().min(10).max(100_000).default(500),

    // Límites de peticiones por IP y por minuto: el global y el de /auth/*
    RATE_LIMIT_GLOBAL_PER_MINUTE: z.coerce.number().int().min(1).max(10_000_000).default(120),
    RATE_LIMIT_AUTH_PER_MINUTE: z.coerce.number().int().min(1).max(10_000_000).default(10),

    // Conexiones máximas del pool; el tope deja margen bajo el max_connections de PostgreSQL (100)
    DB_POOL_MAX: z.coerce.number().int().min(1).max(90).default(10),

    // Procesos que atienden HTTP; con más de uno un proceso principal los reparte y vigila
    WEB_CONCURRENCY: z.coerce.number().int().min(1).max(16).default(1),

    // Cola de notificaciones: el servidor arranca el consumidor salvo que se desactive (réplicas solo HTTP)
    WORKER_ENABLED: booleanFlag('true'),
    NOTIFICATION_ATTEMPTS: z.coerce.number().int().min(1).max(20).default(5),
    NOTIFICATION_BACKOFF_MS: z.coerce.number().int().min(1).max(60_000).default(1000),
    // El correo es adicional a la bandeja y solo sale con esta bandera
    MAIL_ENABLED: booleanFlag('false'),

    // Eventos de dominio: reintentos del consumidor y barrido que reencola los eventos sin procesar
    EVENT_ATTEMPTS: z.coerce.number().int().min(1).max(20).default(5),
    EVENT_BACKOFF_MS: z.coerce.number().int().min(1).max(60_000).default(1000),
    EVENT_SWEEP_INTERVAL_MS: z.coerce.number().int().min(10).max(3_600_000).default(30_000),
    EVENT_SWEEP_MIN_AGE_MS: z.coerce.number().int().min(0).max(3_600_000).default(15_000),
    EVENT_SWEEP_BATCH: z.coerce.number().int().min(1).max(1000).default(100),

    // Reportes: el cómputo pesado va a hilos de trabajo para no bloquear el ciclo de eventos
    REPORT_WORKERS: z.coerce.number().int().min(1).max(8).default(2),
    REPORT_TIMEOUT_MS: z.coerce.number().int().min(100).max(120_000).default(10_000),
    // Por debajo de este número de filas se calcula en línea; con 0 siempre se usa un hilo
    REPORT_INLINE_MAX_ROWS: z.coerce.number().int().min(0).max(1_000_000).default(2000),

    SMTP_HOST: z.string().default('localhost'),
    SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(1025),
    SMTP_USER: z.string().optional(),
    SMTP_PASS: z.string().optional(),
    MAIL_FROM: z.string().default('ChessHub <no-reply@chesshub.local>'),

    APP_BASE_URL: z.url().default('http://localhost:3000'),
    LOG_LEVEL: z.enum(LOG_LEVELS).default('info'),
    STORAGE_DIR: z.string().default('./storage'),
  })
  .superRefine((cfg, ctx) => {
    if (cfg.NODE_ENV !== 'test' && cfg.BCRYPT_COST < MIN_BCRYPT_COST) {
      ctx.addIssue({
        code: 'custom',
        path: ['BCRYPT_COST'],
        message: `fuera de NODE_ENV=test debe ser al menos ${MIN_BCRYPT_COST}`,
      });
    }

    if (cfg.WEB_CONCURRENCY > 1) {
      // Las colas, la caché y los contadores tienen que ser comunes a todos los procesos
      if (!cfg.REDIS_URL) {
        ctx.addIssue({ code: 'custom', path: ['REDIS_URL'], message: 'es obligatoria con WEB_CONCURRENCY mayor que 1' });
      }
      if (cfg.WEB_CONCURRENCY * cfg.DB_POOL_MAX > MAX_TOTAL_CONNECTIONS) {
        ctx.addIssue({
          code: 'custom',
          path: ['DB_POOL_MAX'],
          message: `multiplicado por WEB_CONCURRENCY no puede pasar de ${MAX_TOTAL_CONNECTIONS}`,
        });
      }
      for (const name of ['RATE_LIMIT_GLOBAL_PER_MINUTE', 'RATE_LIMIT_AUTH_PER_MINUTE'] as const) {
        if (cfg[name] < cfg.WEB_CONCURRENCY) {
          ctx.addIssue({ code: 'custom', path: [name], message: 'no puede ser menor que WEB_CONCURRENCY' });
        }
      }
    }

    if (cfg.NODE_ENV === 'production') {
      if (cfg.CORS_ORIGINS.includes('*')) {
        ctx.addIssue({
          code: 'custom',
          path: ['CORS_ORIGINS'],
          message: "en producción no se permite '*'",
        });
      }
    }
  });

export type Env = z.infer<typeof envSchema>;

export function parseEnv(source: Record<string, string | undefined>): Env {
  const cleaned = Object.fromEntries(
    Object.entries(source).filter(([, value]) => value !== undefined && value !== ''),
  );

  const result = envSchema.safeParse(cleaned);
  if (!result.success) {
    const details = result.error.issues
      .map((issue) => `  - ${issue.path.join('.') || '(general)'}: ${issue.message}`)
      .join('\n');
    throw new Error(`Configuración de entorno inválida:\n${details}`);
  }
  return result.data;
}

export const env: Env = parseEnv(process.env);
