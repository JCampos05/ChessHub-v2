import { pino } from 'pino';
import { env } from '../config/env.js';

// Campos que nunca deben llegar a los registros; se exporta para probar la redacción con un destino propio
export const logRedaction = {
  paths: [
    'req.headers.authorization',
    'req.headers.cookie',
    'password',
    'refreshToken',
    'token',
    '*.password',
    '*.refreshToken',
    '*.token',
  ],
  censor: '[REDACTED]',
};

export const logger = pino({
  level: env.LOG_LEVEL,
  redact: logRedaction,
  transport: env.NODE_ENV === 'development' ? { target: 'pino-pretty' } : undefined,
});
