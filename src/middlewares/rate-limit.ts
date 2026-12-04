import type { Request, RequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';
import { env } from '../config/env.js';
import { AppError } from '../shared/errors.js';

interface LimiterOptions {
  windowMs: number;
  limit: number;
  /** Las pruebas de integración lo desactivan; la prueba del límite lo deja activo. */
  skipInTest?: boolean;
  /** Peticiones que no cuentan para el límite. */
  exempt?: (req: Request) => boolean;
}

export function createRateLimiter({ windowMs, limit, skipInTest = true, exempt }: LimiterOptions): RequestHandler {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    skip: (req) => (skipInTest && env.NODE_ENV === 'test') || (exempt?.(req) ?? false),
    handler: (_req, res, next) => {
      const retryAfter = Number(res.getHeader('Retry-After')) || Math.ceil(windowMs / 1000);
      next(
        new AppError(429, 'TOO_MANY_REQUESTS', 'Demasiadas peticiones. Intenta de nuevo en unos momentos', undefined, {
          'Retry-After': String(retryAfter),
        }),
      );
    },
  });
}

const HEALTH_PATH = /^(\/api\/v1)?\/health\/?$/i;

// La vigilancia del servicio no depende del tráfico: la consulta de salud no gasta el límite global
const isHealthCheck = (req: Request): boolean => (req.method === 'GET' || req.method === 'HEAD') && HEALTH_PATH.test(req.path);

export function createGlobalRateLimiter(limit: number, options: { skipInTest?: boolean } = {}): RequestHandler {
  return createRateLimiter({ windowMs: 60_000, limit, exempt: isHealthCheck, ...options });
}

// Cada proceso cuenta en su memoria: se reparte el límite para que la suma nunca pase de lo configurado
export const perProcessLimit = (limit: number, processes: number): number => Math.max(1, Math.floor(limit / processes));

export const authRateLimiter = createRateLimiter({
  windowMs: 60_000,
  limit: perProcessLimit(env.RATE_LIMIT_AUTH_PER_MINUTE, env.WEB_CONCURRENCY),
});

export const globalRateLimiter = createGlobalRateLimiter(
  perProcessLimit(env.RATE_LIMIT_GLOBAL_PER_MINUTE, env.WEB_CONCURRENCY),
);
