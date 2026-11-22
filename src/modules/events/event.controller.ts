import type { Request, Response } from 'express';
import type { ListEventsQuery } from './event.schemas.js';
import { eventService } from './event.service.js';

export const eventController = {
  async list(_req: Request, res: Response): Promise<void> {
    res.status(200).json(await eventService.list(res.locals['query'] as ListEventsQuery));
  },
};
