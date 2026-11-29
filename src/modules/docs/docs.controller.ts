import type { Request, Response } from 'express';
import { docsService } from './docs.service.js';
import { docsUiHtml } from './docs.ui.js';

export const docsController = {
  // Documento OpenAPI 3.0.3
  async json(_req: Request, res: Response): Promise<void> {
    res.status(200).json(await docsService.getDocument());
  },

  // Accept:application/json recibe el estado; cualquier otro (incluido */*) recibe la interfaz.
  ui(req: Request, res: Response): void {
    if (req.accepts(['html', 'json']) === 'json') {
      res.status(200).json({ status: 'ok', timestamp: new Date().toISOString() });
      return;
    }
    res.status(200).type('html').send(docsUiHtml);
  },
};
