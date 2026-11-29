import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import type { OperationDef } from '../../src/domain/openapi/types.js';
import { operations } from '../../src/modules/docs/registry/index.js';

const app = createApp();
const SAMPLE_ID = '0192f7b8-6d3e-7c1a-9b2f-3a4c5d6e7f80';

const label = (op: OperationDef) => `${op.method.toUpperCase()} ${op.path}`;

// Ruta real de la operación: parámetros con un identificador de ejemplo y el prefijo de su servidor
function urlOf(op: OperationDef): string {
  const base = (op.servers?.[0]?.url ?? '/api/v1').replace(/\/$/, '');
  return `${base}${op.path.replace(/:[A-Za-z_][A-Za-z0-9_]*/g, SAMPLE_ID)}`;
}

// Compara lo que el documento declara (`security`) con lo que responde el servidor sin token
async function securityMismatch(op: OperationDef): Promise<string | null> {
  const response = await request(app)[op.method](urlOf(op));
  if (op.public) {
    return response.status === 401 ? `${label(op)} se declara pública pero responde 401` : null;
  }
  if (response.status !== 401) {
    return `${label(op)} se declara protegida pero sin token responde ${response.status}`;
  }
  const body = response.body as Record<string, unknown>;
  const formatoValido =
    body['status'] === 'error' &&
    body['statusCode'] === 401 &&
    typeof body['code'] === 'string' &&
    typeof body['message'] === 'string';
  return formatoValido ? null : `${label(op)} responde 401 sin el formato de error`;
}

describe('[RNF-13][C-10] seguridad declarada contra el comportamiento real', () => {
  it('sin token, cada operación protegida responde 401 con el formato de error', async () => {
    const protegidas = operations.filter((op) => !op.public);
    expect(protegidas.length).toBeGreaterThan(50);
    const problemas: string[] = [];
    for (const op of protegidas) {
      const problema = await securityMismatch(op);
      if (problema) problemas.push(problema);
    }
    expect(problemas).toEqual([]);
  });

  it('cada operación pública responde algo distinto de 401', async () => {
    const publicas = operations.filter((op) => op.public);
    expect(publicas.map(label).sort()).toEqual(
      expect.arrayContaining(['GET /health', 'POST /auth/login', 'POST /auth/refresh-token', 'POST /auth/register']),
    );
    const problemas: string[] = [];
    for (const op of publicas) {
      const problema = await securityMismatch(op);
      if (problema) problemas.push(problema);
    }
    expect(problemas).toEqual([]);
  });

  it('detecta una discrepancia y nombra la operación', async () => {
    const protegidaComoPublica: OperationDef = { ...operations.find((op) => label(op) === 'GET /auth/me')!, public: true };
    const publicaComoProtegida: OperationDef = { ...operations.find((op) => label(op) === 'POST /auth/login')!, public: false };
    expect(await securityMismatch(protegidaComoPublica)).toBe('GET /auth/me se declara pública pero responde 401');
    expect(await securityMismatch(publicaComoProtegida)).toMatch(/^POST \/auth\/login se declara protegida pero sin token responde \d+$/);
  });
});
