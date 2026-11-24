export interface FieldError {
  field: string;
  message: string;
}

export class AppError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
    public readonly errors?: FieldError[],
    public readonly headers?: Record<string, string>,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export const badRequest = (message: string, errors?: FieldError[], code = 'VALIDATION_ERROR') =>
  new AppError(400, code, message, errors);

// El cuerpo menciona un registro (torneo, jugador, categoría...) que no existe o está inactivo
export const referenceNotFound = (field: string, message: string) =>
  new AppError(400, 'REFERENCE_NOT_FOUND', 'Los datos enviados hacen referencia a un registro que no existe', [
    { field, message },
  ]);

export const unauthorized = (code: string, message: string) => new AppError(401, code, message);

export const forbidden = (code: string, message: string) => new AppError(403, code, message);

export const notFound = (message = 'El recurso solicitado no existe') =>
  new AppError(404, 'NOT_FOUND', message);

export const conflict = (code: string, message: string) => new AppError(409, code, message);

export const unprocessable = (message: string, errors?: FieldError[]) =>
  new AppError(422, 'UNPROCESSABLE_ENTITY', message, errors);

// La cola de notificaciones no acepta trabajos (Redis caído o cola cerrada): la operación se revierte y se puede reintentar
export const queueUnavailable = () =>
  new AppError(503, 'QUEUE_UNAVAILABLE', 'No se pudo registrar la notificación del cambio; intenta de nuevo en un momento');

// El cálculo de un reporte superó el tiempo máximo: se puede reintentar en unos segundos
export const REPORT_RETRY_AFTER_SECONDS = 5;
export const reportTimeout = () =>
  new AppError(
    503,
    'REPORT_TIMEOUT',
    'El reporte tardó demasiado en calcularse; intenta de nuevo en unos segundos',
    undefined,
    { 'Retry-After': String(REPORT_RETRY_AFTER_SECONDS) },
  );

export const tooManyRequests =(code: string, message: string, retryAfterSeconds: number) =>
  new AppError(429, code, message, undefined, { 'Retry-After': String(retryAfterSeconds) });
