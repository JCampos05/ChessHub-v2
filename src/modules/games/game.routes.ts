import { Router } from 'express';
import { authenticate } from '../../middlewares/authenticate.js';
import { authorize } from '../../middlewares/authorize.js';
import { uuidParam, validateBody, validateQuery } from '../../shared/validate.js';
import { gameFromParam } from './game.context.js';
import { gameController } from './game.controller.js';
import { createGameSchema, listGamesQuerySchema, updateGameSchema } from './game.schemas.js';
import { gameResultController } from './result/game-result.controller.js';
import {
  pendingGamesQuerySchema,
  recordResultSchema,
  resultHistoryQuerySchema,
} from './result/game-result.schemas.js';

export const gameRouter = Router();

gameRouter.use(authenticate);

gameRouter.get('/', validateQuery(listGamesQuerySchema), gameController.list);
// El torneo viaja en el cuerpo: el permiso por torneo se evalúa en el servicio
gameRouter.post('/', authorize('game:manage'), validateBody(createGameSchema), gameController.create);

// Rutas fijas antes de /:id para que «pendientes» no se confunda con un identificador
gameRouter.get(['/pendientes', '/pending'], validateQuery(pendingGamesQuerySchema), gameResultController.pending);

// Resultado: PUT y PATCH equivalentes
gameRouter.put(['/:id/resultado', '/:id/result'], uuidParam('id'), authorize('game:manage', gameFromParam), validateBody(recordResultSchema), gameResultController.record);
gameRouter.patch(['/:id/resultado', '/:id/result'], uuidParam('id'), authorize('game:manage', gameFromParam), validateBody(recordResultSchema),gameResultController.record);
gameRouter.get(['/:id/historial-resultados', '/:id/result-history'], uuidParam('id'), validateQuery(resultHistoryQuerySchema), gameResultController.history);

gameRouter.get('/:id', uuidParam('id'), gameController.getById);
gameRouter.patch('/:id', uuidParam('id'), authorize('game:manage', gameFromParam), validateBody(updateGameSchema), gameController.update);
gameRouter.delete('/:id', uuidParam('id'), authorize('game:manage', gameFromParam), gameController.remove);