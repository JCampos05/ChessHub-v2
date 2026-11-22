import { Router } from 'express';
import { authenticate } from '../../middlewares/authenticate.js';
import { validateQuery } from '../../shared/validate.js';
import { requireAuditRead } from '../audit/audit.access.js';
import { eventController } from './event.controller.js';
import { listEventsQuerySchema } from './event.schemas.js';

export const eventRouter = Router();

eventRouter.use(authenticate);

eventRouter.get('/', requireAuditRead, validateQuery(listEventsQuerySchema), eventController.list);
