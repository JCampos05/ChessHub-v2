import { Router } from 'express';
import { authenticate } from '../../middlewares/authenticate.js';
import { validateQuery } from '../../shared/validate.js';
import { requireAuditRead } from './audit.access.js';
import { auditController } from './audit.controller.js';
import { listAuditLogsQuerySchema } from './audit.schemas.js';

export const auditRouter = Router();

auditRouter.use(authenticate);

auditRouter.get('/', requireAuditRead, validateQuery(listAuditLogsQuerySchema), auditController.list);
