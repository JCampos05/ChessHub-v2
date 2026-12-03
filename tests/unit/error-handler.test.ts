import type { NextFunction, Request, Response } from 'express';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { errorHandler } from '../../src/middlewares/error-handler.js';
import { AppError } from '../../src/shared/errors.js';

// Respuesta mínima: guarda el código y el cuerpo que el manejador envía
function run(error: unknown) {
  const res = { status: vi.fn().mockReturnThis(), json: vi.fn(), set: vi.fn() };
  errorHandler(error, { id: 'req-123' } as unknown as Request, res as unknown as Response, vi.fn() as unknown as NextFunction);
  return { res, status: res.status.mock.calls[0]?.[0] as number, body: res.json.mock.calls[0]?.[0] as Record<string, unknown> };
}

describe('manejador de errores (RNF-12, M-5)', () => {
  it('un AppError conserva su código, su mensaje y sus errores de campo', () => {
    const { status, body } = run(new AppError(409, 'CONFLICTO', 'Choque', [{ field: 'a', message: 'mal' }]));

    expect(status).toBe(409);
    expect(body).toEqual({
      status: 'error',
      statusCode: 409,
      code: 'CONFLICTO',
      message: 'Choque',
      errors: [{ field: 'a', message: 'mal' }],
    });
  });

  it('un AppError con cabeceras las envía (p. ej. Retry-After)', () => {
    const { res, status } = run(new AppError(429, 'RATE_LIMITED', 'Demasiadas peticiones', undefined, { 'Retry-After': '30' }));

    expect(status).toBe(429);
    expect(res.set).toHaveBeenCalledWith({ 'Retry-After': '30' });
  });

  it('un error de Zod sin capturar responde 400 VALIDATION_ERROR con el detalle por campo', () => {
    const parsed = z.object({ nombre: z.string() }).safeParse({});

    const { status, body } = run(parsed.error);

    expect(status).toBe(400);
    expect(body).toMatchObject({ code: 'VALIDATION_ERROR', message: 'Los datos enviados no son válidos' });
    expect(body['errors']).toEqual([expect.objectContaining({ field: 'nombre' })]);
  });

  it('un JSON mal formado responde 400 MALFORMED_JSON', () => {
    const { status, body } = run({ type: 'entity.parse.failed' });

    expect(status).toBe(400);
    expect(body['code']).toBe('MALFORMED_JSON');
  });

  it('un cuerpo demasiado grande responde 413 PAYLOAD_TOO_LARGE', () => {
    const { status, body } = run({ type: 'entity.too.large' });

    expect(status).toBe(413);
    expect(body['code']).toBe('PAYLOAD_TOO_LARGE');
  });

  it('una clave foránea de Prisma (P2003) responde 400 REFERENCE_NOT_FOUND', () => {
    const { status, body } = run(Object.assign(new Error('fk'), { code: 'P2003' }));

    expect(status).toBe(400);
    expect(body).toMatchObject({ code: 'REFERENCE_NOT_FOUND' });
  });

  it('una unicidad de Prisma (P2002) responde 409 CONFLICT', () => {
    const { status, body } = run(Object.assign(new Error('unique'), { code: 'P2002' }));

    expect(status).toBe(409);
    expect(body).toMatchObject({ code: 'CONFLICT', message: 'Ya existe un registro con esos datos' });
  });

  it('un error de cliente de Express (estado 4xx) responde ese estado con un mensaje genérico, no 500 (H-08)', () => {
    const uri = Object.assign(new URIError('URI malformed: /secreta'), { status: 400, statusCode: 400 });
    const { status, body } = run(uri);

    expect(status).toBe(400);
    expect(body).toMatchObject({ code: 'BAD_REQUEST', message: 'La petición no es válida' });
    expect(JSON.stringify(body)).not.toContain('secreta');
  });

  it('un error de cliente con otro estado 4xx usa CLIENT_ERROR y conserva el estado', () => {
    const { status, body } = run(Object.assign(new Error('charset'), { status: 415 }));

    expect(status).toBe(415);
    expect(body['code']).toBe('CLIENT_ERROR');
  });

  it.each([[{ status: 500 }], [{ statusCode: 302 }], [{ status: '404' }]])(
    'un estado que no es de cliente (%j) sigue siendo 500',
    (thrown) => {
      expect(run(thrown).status).toBe(500);
    },
  );

  it('un error que no es de la aplicación responde 500 genérico con el id de la petición y sin detalles internos', () => {
    const { status, body } = run(new Error('contraseña de la base: secreta'));

    expect(status).toBe(500);
    expect(body['code']).toBe('INTERNAL_ERROR');
    expect(body['message']).toContain('req-123');
    expect(JSON.stringify(body)).not.toContain('secreta');
  });

  it.each([[null], [undefined], ['texto'], [42], [{ code: 7 }], [{ type: 'otro' }]])(
    'un valor lanzado inesperado (%j) también responde 500 sin romper el manejador',
    (thrown) => {
      expect(run(thrown).status).toBe(500);
    },
  );
});
