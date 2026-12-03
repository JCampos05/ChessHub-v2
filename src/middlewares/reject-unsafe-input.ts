import type { NextFunction, Request, Response } from 'express';
import { badRequest, unprocessable } from '../shared/errors.js';
import { findUnsafeInput, queryHasNullByte } from '../shared/unsafe-input.js';

// Rechaza en el borde lo que la base de datos no admite: bytes nulos en la consulta (422) o en el cuerpo (400)
// y cuerpos anidados sin sentido. Va después del intérprete de JSON.
export function rejectUnsafeInput(req: Request, _res: Response, next: NextFunction): void {
  if (queryHasNullByte(req.originalUrl)) {
    return next(
      unprocessable('Los parámetros de consulta no son válidos', [
        { field: 'query', message: 'Los parámetros no pueden contener caracteres nulos' },
      ]),
    );
  }

  const found = findUnsafeInput(req.body);
  if (found) {
    const message =
      found.reason === 'null-byte' ? 'El texto no puede contener caracteres nulos' : 'La estructura enviada está demasiado anidada';
    return next(badRequest('Los datos enviados no son válidos', [{ field: found.path || 'body', message }]));
  }
  next();
}
