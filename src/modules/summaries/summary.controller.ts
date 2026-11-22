import type { Request, Response } from 'express';
import { summaryService } from './summary.service.js';

export const summaryController = {
  async get(req: Request, res: Response): Promise<void> {
    res.status(200).json(await summaryService.getByTournament(String(req.params['id'])));
  },
};
