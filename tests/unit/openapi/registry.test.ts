import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { toInputJsonSchema } from '../../../src/domain/openapi/schema-input.js';
import type { OperationDef } from '../../../src/domain/openapi/types.js';
import { idParams, listEnvelope, TAG_DEFS } from '../../../src/modules/docs/registry/common.js';
import { operations } from '../../../src/modules/docs/registry/index.js';

const label = (op: OperationDef) => `${op.method.toUpperCase()} ${op.path}`;
const find = (method: string, path: string) => operations.find((op) => op.method === method && op.path === path);

describe('[RNF-13] registro de operaciones', () => {
  it('cada operación tiene resumen y una etiqueta que existe en español', () => {
    const tags = new Set(TAG_DEFS.map((tag) => tag.name));
    for (const op of operations) {
      expect(op.summary.length, label(op)).toBeGreaterThan(0);
      expect(tags.has(op.tag), `${label(op)} usa la etiqueta «${op.tag}»`).toBe(true);
    }
  });

  it('las operaciones protegidas declaran 401 y 403', () => {
    for (const op of operations.filter((o) => !o.public)) {
      expect(op.errors, label(op)).toContain(401);
      expect(op.errors, label(op)).toContain(403);
    }
  });

  it('no hay método y ruta repetidos', () => {
    const keys = operations.map(label);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('ningún esquema del registro produce un JSON Schema vacío', () => {
    for (const op of operations) {
      for (const [parte, schema] of [['params', op.params], ['query', op.query], ['body', op.body]] as const) {
        if (!schema) continue;
        const json = toInputJsonSchema(schema);
        expect(Object.keys(json).length, `${label(op)} · ${parte}`).toBeGreaterThan(0);
      }
    }
  });

  it('toda operación declara al menos una respuesta 2xx', () => {
    for (const op of operations) {
      expect(op.responses.some((r) => r.status >= 200 && r.status < 300), label(op)).toBe(true);
    }
  });

  it('register, login y refresh-token son públicas; me y logout, protegidas', () => {
    expect(find('post', '/auth/register')?.public).toBe(true);
    expect(find('post', '/auth/login')?.public).toBe(true);
    expect(find('post', '/auth/refresh-token')?.public).toBe(true);
    expect(find('get', '/auth/me')?.public).toBeFalsy();
    expect(find('post', '/auth/logout')?.public).toBeFalsy();
  });

  it('refresh-token declara el alias /auth/refresh', () => {
    expect(find('post', '/auth/refresh-token')?.aliases).toEqual(['/auth/refresh']);
  });

  it('la raíz declara su propio servidor y la salud es pública', () => {
    expect(find('get', '/')?.servers).toEqual([{ url: '/', description: 'Raíz del servidor' }]);
    expect(find('get', '/health')?.public).toBe(true);
  });

  it('el cuerpo de registro conserva los campos del esquema Zod (no se pierde por el preprocess)', () => {
    const json = toInputJsonSchema(find('post', '/auth/register')!.body!);
    expect(Object.keys(json.properties as object)).toEqual(['email', 'password', 'fullName']);
    expect(json.required).toEqual(['email', 'password']);
  });
});

describe('[RNF-13] piezas comunes del registro', () => {
  it('idParams exige un uuid', () => {
    expect(idParams.safeParse({ id: '0192f7b8-6d3e-7c1a-9b2f-3a4c5d6e7f80' }).success).toBe(true);
    expect(idParams.safeParse({ id: 'no-es-uuid' }).success).toBe(false);
  });

  it('listEnvelope arma { data, meta } con la paginación', () => {
    const lista = listEnvelope(z.object({ id: z.string() }));
    expect(
      lista.safeParse({ data: [{ id: 'a' }], meta: { page: 1, limit: 20, total: 1, totalPages: 1 } }).success,
    ).toBe(true);
    expect(lista.safeParse({ data: [{ id: 'a' }] }).success).toBe(false);
  });
});
