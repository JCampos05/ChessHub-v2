import type { NextFunction, Request, Response } from 'express';
import { runWithRequestContext, type RequestContext } from '../lib/request-context.js';
import { sessionRepository } from '../modules/auth/session.repository.js';
import { verifyAccessToken } from '../modules/auth/tokens.js';
import { userRepository } from '../modules/users/user.repository.js';
import { forbidden, unauthorized } from '../shared/errors.js';
import { REQUEST_CONTEXT_KEY } from './request-id.js';

export interface AuthContext {
  userId: string;
  sessionId: string;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      auth?: AuthContext;
    }
  }
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Fija el actor en el contexto de la petición y continúa dentro de él. El contexto se reabre aquí porque la
// lectura del cuerpo (flujos de Node) puede haber perdido el almacenamiento asíncrono de los pasos anteriores
function continueWithActor(req: Request, res: Response, next: NextFunction, actorId: string): void {
  const stored = res.locals?.[REQUEST_CONTEXT_KEY] as RequestContext | undefined;
  const context: RequestContext = stored ?? { requestId: req.id === undefined ? undefined : String(req.id), ip: req.ip };
  context.actorId = actorId;
  runWithRequestContext(context, next);
}

export async function authenticate(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const header = req.get('authorization');
    if (!header) throw unauthorized('TOKEN_MISSING', 'Falta el token de acceso');

    const [scheme, token] = header.split(' ');
    if (scheme?.toLowerCase() !== 'bearer' || !token) {
      throw unauthorized('TOKEN_INVALID', 'El token de acceso no es válido');
    }

    const claims = verifyAccessToken(token);
    if (!UUID_PATTERN.test(claims.sessionId) || !UUID_PATTERN.test(claims.userId)) {
      throw unauthorized('TOKEN_INVALID', 'El token de acceso no es válido');
    }

    const session = await sessionRepository.findById(claims.sessionId);
    if (!session || session.userId !== claims.userId) {
      throw unauthorized('SESSION_NOT_FOUND', 'La sesión ya no existe. Inicia sesión de nuevo');
    }

    const now = new Date();
    if (session.revokedAt) {
      throw unauthorized('SESSION_REVOKED', 'Tu sesión fue cerrada. Inicia sesión de nuevo');
    }
    if (session.expiresAt <= now || session.absoluteExpiresAt <= now) {
      throw unauthorized('SESSION_EXPIRED', 'Tu sesión expiró. Inicia sesión de nuevo');
    }

    const user = await userRepository.findById(claims.userId);
    if (!user) throw unauthorized('SESSION_NOT_FOUND', 'La sesión ya no existe. Inicia sesión de nuevo');
    if (!user.isActive) throw forbidden('ACCOUNT_DISABLED', 'La cuenta está desactivada');

    req.auth = { userId: claims.userId, sessionId: claims.sessionId };
    continueWithActor(req, res, next, claims.userId);
  } catch (error) {
    next(error);
  }
}
