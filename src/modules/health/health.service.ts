import { redisHealth, type RedisState } from '../../lib/redis.js';
import { healthRepository } from './health.repository.js';

export interface HealthReport {
  database: 'up' | 'down';
  redis: RedisState;
  // Causa del fallo de la base, solo para el registro; nunca sale en la respuesta
  error?: unknown;
}

export const healthService = {
  // La base de datos decide el estado del servicio. Redis solo informa: sin él la caché usa la memoria
  // del proceso, así que su caída degrada el rendimiento pero no la disponibilidad
  async check(): Promise<HealthReport> {
    const redis = await redisHealth.check();
    try {
      await healthRepository.ping();
      return { database: 'up', redis };
    } catch (error) {
      return { database: 'down', redis, error };
    }
  },
};
