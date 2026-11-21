import type { Request, Response } from 'express';
import type { PendingGamesQuery, ResultHistoryQuery } from './game-result.schemas.js';
import { gameResultService } from './game-result.service.js';

export const gameResultController = {
  async record(req: Request, res: Response): Promise<void> {
    res.status(200).json(await gameResultService.record(String(req.params['id']), req.body, req.auth!.userId));
  },

  async history(req: Request, res: Response): Promise<void> {
    res.status(200).json(await gameResultService.history(String(req.params['id']), res.locals['query'] as ResultHistoryQuery));
  },

  async pending(req: Request, res: Response): Promise<void> {
    res.status(200).json(await gameResultService.listPending(res.locals['query'] as PendingGamesQuery, req.auth!.userId));
  },
};
