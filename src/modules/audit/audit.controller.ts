import type { Request, Response } from 'express';
import type { ListAuditLogsQuery } from './audit.schemas.js';
import { auditService } from './audit.service.js';

export const auditController = {
  async list(_req: Request, res: Response): Promise<void> {
    res.status(200).json(await auditService.list(res.locals['query'] as ListAuditLogsQuery));
  },
};
