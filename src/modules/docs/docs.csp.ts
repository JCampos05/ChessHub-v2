import type { NextFunction, Request, Response } from 'express';

// Lo mínimo que necesita la interfaz de Swagger UI: sus propios scripts y estilos, imágenes incrustadas
// y peticiones al mismo origen.
export const DOCS_CSP_DIRECTIVES: Readonly<Record<string, readonly string[]>> = {
  'default-src': ["'self'"],
  'script-src': ["'self'"],
  'style-src': ["'self'", "'unsafe-inline'"],
  'img-src': ["'self'", 'data:'],
  'font-src': ["'self'", 'data:'],
  'connect-src': ["'self'"],
  'base-uri': ["'self'"],
  'form-action': ["'self'"],
  'frame-ancestors': ["'self'"],
  'object-src': ["'none'"],
};

export const DOCS_CSP = Object.entries(DOCS_CSP_DIRECTIVES)
  .map(([directive, sources]) => `${directive} ${sources.join(' ')}`)
  .join('; ');

// Reemplaza la política de `helmet` solo en /api/docs; el resto de la API conserva la suya.
export function docsCsp(_req: Request, res: Response, next: NextFunction): void {
  res.setHeader('Content-Security-Policy', DOCS_CSP);
  next();
}
