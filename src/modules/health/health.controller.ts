import type { Request, Response } from 'express';
import { logger } from '../../lib/logger.js';
import { healthService } from './health.service.js';

export async function healthCheck(req: Request, res: Response): Promise<void> {
  const base = { timestamp: new Date().toISOString(), uptime: Math.round(process.uptime()) };
  const report = await healthService.check();

  if (report.database === 'up') {
    res.status(200).json({ status: 'ok', ...base, database: 'up', redis: report.redis });
    return;
  }
  logger.error({ err: report.error, requestId: req.id }, 'La verificación de salud falló');
  res.status(503).json({ status: 'error', ...base, database: 'down', redis: report.redis });
}

export function rootInfo(_req: Request, res: Response): void {
  res.status(200).json({ name: 'ChessHub API', status: 'ok', health: '/api/v1/health' });
}
