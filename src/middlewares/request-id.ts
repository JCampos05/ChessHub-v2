import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { runWithRequestContext, type RequestContext } from '../lib/request-context.js';

// Clave en res.locals donde se guarda el contexto de la petición para poder reabrirlo más adelante
export const REQUEST_CONTEXT_KEY = 'requestContext';

export function requestId(req: Request, res: Response, next: NextFunction): void {
  const id = randomUUID();
  req.id = id;
  res.setHeader('X-Request-Id', id);

  const context: RequestContext = { requestId: id, ip: req.ip };
  res.locals[REQUEST_CONTEXT_KEY] = context;
  runWithRequestContext(context, next);
}
