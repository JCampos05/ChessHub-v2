import { describe, expect, it } from 'vitest';
import { docsService } from '../../../src/modules/docs/docs.service.js';
import { operations } from '../../../src/modules/docs/registry/index.js';

// Dominios reservados para ejemplos (RFC 2606): cualquier otro se considera un correo real
const SAFE_EMAIL_DOMAINS = new Set(['example.com', 'example.org', 'example.net', 'example.test']);
const SENSITIVE_KEYS = new Set(['phone', 'telefono', 'birthDate', 'fechaNacimiento', 'nationalId', 'curp']);

function strings(node: unknown, path: string, found: Array<{ path: string; value: string }>): void {
  if (typeof node === 'string') {
    found.push({ path, value: node });
  } else if (Array.isArray(node)) {
    node.forEach((item, index) => strings(item, `${path}[${index}]`, found));
  } else if (typeof node === 'object' && node !== null) {
    for (const [key, value] of Object.entries(node)) {
      // Las expresiones regulares de los esquemas no son datos
      if (key === 'pattern') continue;
      strings(value, `${path}.${key}`, found);
    }
  }
}

function sensitiveKeys(node: unknown, path: string, found: string[]): void {
  if (Array.isArray(node)) {
    node.forEach((item, index) => sensitiveKeys(item, `${path}[${index}]`, found));
  } else if (typeof node === 'object' && node !== null) {
    for (const [key, value] of Object.entries(node)) {
      if (SENSITIVE_KEYS.has(key) && value !== null && value !== undefined) found.push(`${path}.${key}`);
      sensitiveKeys(value, `${path}.${key}`, found);
    }
  }
}

// Todos los ejemplos del documento (de petición y de respuesta)
function examples(node: unknown, path: string, found: Array<{ path: string; value: unknown }>): void {
  if (Array.isArray(node)) {
    node.forEach((item, index) => examples(item, `${path}[${index}]`, found));
  } else if (typeof node === 'object' && node !== null) {
    for (const [key, value] of Object.entries(node)) {
      if (key === 'example') found.push({ path: `${path}.example`, value });
      else examples(value, `${path}.${key}`, found);
    }
  }
}

describe('[RNF-13][C-15][C-52] el documento no contiene datos personales', () => {
  it('no hay correos con dominios reales, teléfonos de 10 dígitos ni identificaciones en ningún texto', async () => {
    const document = await docsService.getDocument();
    const found: Array<{ path: string; value: string }> = [];
    strings(document, '$', found);
    expect(found.length).toBeGreaterThan(100);

    const problemas: string[] = [];
    for (const { path, value } of found) {
      for (const match of value.matchAll(/[\w.+-]+@([\w-]+(?:\.[\w-]+)+)/g)) {
        if (!SAFE_EMAIL_DOMAINS.has((match[1] ?? '').toLowerCase())) problemas.push(`${path}: correo ${match[0]}`);
      }
      if (/(?<!\d)\d{10}(?!\d)/.test(value)) problemas.push(`${path}: teléfono de 10 dígitos`);
      if (/\b[A-Z]{4}\d{6}[HM][A-Z]{5}[A-Z0-9]\d\b/.test(value)) problemas.push(`${path}: identificación (CURP)`);
    }
    expect(problemas).toEqual([]);
  });

  it('los ejemplos no traen teléfono, fecha de nacimiento ni documentos de identidad', async () => {
    const document = await docsService.getDocument();
    const encontrados: Array<{ path: string; value: unknown }> = [];
    examples(document, '$', encontrados);
    expect(encontrados.length).toBeGreaterThan(3);

    const problemas: string[] = [];
    for (const { path, value } of encontrados) sensitiveKeys(value, path, problemas);
    expect(problemas).toEqual([]);
  });

  it('el detector encuentra un correo real y un teléfono si los hubiera', () => {
    const found: Array<{ path: string; value: string }> = [];
    strings({ a: 'escribe a persona@gmail.com', b: { c: 'tel 6671234567' } }, '$', found);
    expect(found.some(({ value }) => /@gmail\.com/.test(value))).toBe(true);
    expect(found.some(({ value }) => /(?<!\d)\d{10}(?!\d)/.test(value))).toBe(true);
    const claves: string[] = [];
    sensitiveKeys({ player: { phone: '6671234567' } }, '$', claves);
    expect(claves).toEqual(['$.player.phone']);
  });
});

describe('[RNF-13] los ejemplos son válidos contra su propio esquema', () => {
  it('cada ejemplo de petición cumple el esquema del cuerpo', () => {
    const conEjemplo = operations.filter((op) => op.bodyExample !== undefined);
    expect(conEjemplo.length).toBeGreaterThanOrEqual(5);
    for (const op of conEjemplo) {
      const resultado = op.body!.safeParse(op.bodyExample);
      expect(resultado.success, `${op.method.toUpperCase()} ${op.path}: ${JSON.stringify(resultado.error?.issues)}`).toBe(true);
    }
  });

  it('cada ejemplo de respuesta cumple su esquema', () => {
    let revisados = 0;
    for (const op of operations) {
      for (const response of op.responses) {
        if (response.example === undefined || !response.schema) continue;
        revisados += 1;
        const resultado = response.schema.safeParse(response.example);
        expect(resultado.success, `${op.method.toUpperCase()} ${op.path} ${response.status}`).toBe(true);
      }
    }
    expect(revisados).toBeGreaterThanOrEqual(2);
  });
});
