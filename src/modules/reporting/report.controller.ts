import type { Request, Response } from 'express';
import type { AggregateQuery, StandingsQuery, TournamentStandingsQuery, TournamentTiebreaksQuery } from './report.schemas.js';
import { reportService } from './report.service.js';

const userId = (req: Request) => req.auth!.userId;
const tournamentId = (req: Request) => String(req.params['id']);

export const reportController = {
  async standings(req: Request, res: Response): Promise<void> {
    res.status(200).json(await reportService.standings(userId(req), res.locals['query'] as StandingsQuery));
  },

  async analytics(req: Request, res: Response): Promise<void> {
    res.status(200).json(await reportService.analytics(userId(req), res.locals['query'] as AggregateQuery));
  },

  async balance(req: Request, res: Response): Promise<void> {
    res.status(200).json(await reportService.balance(userId(req), res.locals['query'] as AggregateQuery));
  },

  async tournamentStandings(req: Request, res: Response): Promise<void> {
    res
      .status(200)
      .json(await reportService.tournamentStandings(userId(req), tournamentId(req), res.locals['query'] as TournamentStandingsQuery));
  },

  async tournamentTiebreaks(req: Request, res: Response): Promise<void> {
    res
      .status(200)
      .json(await reportService.tournamentTiebreaks(userId(req), tournamentId(req), res.locals['query'] as TournamentTiebreaksQuery));
  },
};
