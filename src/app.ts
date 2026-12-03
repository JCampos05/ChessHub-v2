import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import { env } from './config/env.js';
import { logger } from './lib/logger.js';
import { errorHandler } from './middlewares/error-handler.js';
import { notFoundHandler } from './middlewares/not-found.js';
import { globalRateLimiter } from './middlewares/rate-limit.js';
import { rejectUnsafeInput } from './middlewares/reject-unsafe-input.js';
import { requestId } from './middlewares/request-id.js';
import { auditRouter } from './modules/audit/audit.routes.js';
import { authRouter } from './modules/auth/auth.routes.js';
import { categoryRouter } from './modules/categories/category.routes.js';
import { docsController } from './modules/docs/docs.controller.js';
import { docsCsp } from './modules/docs/docs.csp.js';
import { DOCS_JSON_PATHS, docsRouter } from './modules/docs/docs.routes.js';
import { rootInfo } from './modules/health/health.controller.js';
import { eventRouter } from './modules/events/event.routes.js';
import { gameRouter } from './modules/games/game.routes.js';
import { healthRouter } from './modules/health/health.routes.js';
import { notificationRouter } from './modules/notifications/notification.routes.js';
import { pairingRouter } from './modules/pairings/pairing.routes.js';
import { playerRouter } from './modules/players/player.routes.js';
import { reportRouter } from './modules/reporting/report.routes.js';
import { roundRouter } from './modules/rounds/round.routes.js';
import { tournamentRouter } from './modules/tournaments/tournament.routes.js';

// Crea la aplicación sin escuchar en un puerto, para poder usarla con Supertest
export function createApp(): Express {
  const app = express();
  app.disable('x-powered-by');

  app.use(requestId);
  app.use(
    pinoHttp({
      logger,
      genReqId: (req) => String(req.id),
      autoLogging: env.NODE_ENV !== 'test',
    }),
  );
  // La API no se incrusta en marcos de ningún origen (R-SEG-09)
  app.use(helmet({ frameguard: { action: 'deny' } }));
  app.use(cors({ origin: env.CORS_ORIGINS.length > 0 ? env.CORS_ORIGINS : false }));
  app.use(express.json({ limit: '100kb' }));
  app.use(rejectUnsafeInput);
  app.use(globalRateLimiter);

  app.get('/', rootInfo);
  app.use(healthRouter);
  app.use('/api/v1', healthRouter);
  app.use('/api/v1/auth', authRouter);
  app.use('/api/v1/players', playerRouter);
  app.use('/api/v1/jugadores', playerRouter);
  app.use('/api/v1/categorias', categoryRouter);
  app.use('/api/v1/categories', categoryRouter);
  app.use('/api/v1/torneos', tournamentRouter);
  app.use('/api/v1/tournaments', tournamentRouter);
  app.use('/api/v1/rondas', roundRouter);
  app.use('/api/v1/rounds', roundRouter);
  app.use('/api/v1/emparejamientos', pairingRouter);
  app.use('/api/v1/pairings', pairingRouter);
  app.use('/api/v1/partidas', gameRouter);
  app.use('/api/v1/games', gameRouter);
  app.use('/api/v1/audit-logs', auditRouter);
  app.use('/api/v1/eventos', eventRouter);
  app.use('/api/v1/events', eventRouter);
  app.use('/api/v1/reportes', reportRouter);
  app.use('/api/v1/reports', reportRouter);
  app.use('/api/v1/notificaciones', notificationRouter);
  app.use('/api/v1/notifications', notificationRouter);

  // Documentación pública (OpenAPI): fuera de /api/v1 y sin autenticación
  app.use('/api/docs', docsCsp, docsRouter);
  app.get(DOCS_JSON_PATHS, docsController.json);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
