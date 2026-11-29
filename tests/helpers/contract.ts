import type { Express } from 'express';
import request from 'supertest';
import type { HttpMethod, OperationDef } from '../../src/domain/openapi/types.js';
import { operations } from '../../src/modules/docs/registry/index.js';
import { bearer } from './auth.js';

// Valida las respuestas 2xx JSON contra el esquema Zod que el registro declara para esa operación.
// Un alias en inglés se resuelve a la operación en español; lo que no tiene esquema se omite y queda listado.

const DEFAULT_BASE = '/api/v1';
const DOCS_PREFIX = '/api/docs';

interface Candidate {
  operation: OperationDef;
  method: string;
  pattern: RegExp;
  parameters: number;
}

const label = (operation: OperationDef) => `${operation.method.toUpperCase()} ${operation.path}`;

function toPattern(fullPath: string): RegExp {
  const escaped = fullPath.replace(/[.*+?^$()|[\]\\]/g, '\\$&');
  return new RegExp(`^${escaped.replace(/\{[^}]+\}|:[A-Za-z_][A-Za-z0-9_]*/g, '[^/]+')}/?$`);
}

function buildCandidates(): Candidate[] {
  const found: Candidate[] = [];
  for (const operation of operations) {
    const bases = operation.servers?.map((server) => server.url) ?? [DEFAULT_BASE];
    for (const base of bases) {
      const prefix = base === '/' ? '' : base.replace(/\/$/, '');
      for (const path of [operation.path, ...(operation.aliases ?? [])]) {
        const full = `${prefix}${path}`;
        found.push({
          operation,
          method: operation.method.toUpperCase(),
          pattern: toPattern(full),
          parameters: (full.match(/\{[^}]+\}|:[A-Za-z_]\w*/g) ?? []).length,
        });
      }
    }
  }
  // Las rutas con menos parámetros primero: /partidas/pendientes gana a /partidas/{id}
  return found.sort((a, b) => a.parameters - b.parameters);
}

const candidates = buildCandidates();

// Operaciones cuya respuesta no se validó, con el motivo; se imprime al terminar la prueba
export const omitted = new Map<string, string>();

export function findOperation(method: string, path: string): OperationDef | undefined {
  const verb = method.toUpperCase();
  return candidates.find((candidate) => candidate.method === verb && candidate.pattern.test(path))?.operation;
}

export interface ContractInput {
  method: string;
  url: string;
  status: number;
  contentType?: string | undefined;
  body: unknown;
}

// Lanza un error con el nombre de la operación si la respuesta no cumple lo documentado
export function assertContract({ method, url, status, contentType, body }: ContractInput): void {
  if (status < 200 || status >= 300) return;
  const path = url.split('?')[0] ?? url;
  const verb = method.toUpperCase();

  if (path.startsWith(DOCS_PREFIX)) {
    omitted.set(`${verb} ${path}`, 'la documentación no se documenta a sí misma');
    return;
  }
  const operation = findOperation(method, path);
  if (!operation) throw new Error(`Contrato: ${verb} ${path} no está documentada en el registro`);

  const declared = operation.responses.find((response) => response.status === status);
  if (!declared) throw new Error(`Contrato: ${label(operation)} respondió ${status} y el registro no lo declara`);
  if (declared.binary) {
    omitted.set(label(operation), 'descarga binaria');
    return;
  }
  if (!declared.schema) {
    omitted.set(label(operation), 'sin esquema de respuesta');
    return;
  }
  if (!contentType?.includes('json')) {
    throw new Error(`Contrato: ${label(operation)} debía responder JSON y respondió ${contentType ?? 'sin tipo'}`);
  }

  const result = declared.schema.safeParse(body);
  if (!result.success) {
    const issues = result.error.issues.map((issue) => `${issue.path.join('.') || '(raíz)'}: ${issue.message}`).join('; ');
    throw new Error(`Contrato incumplido en ${label(operation)} (${status}): ${issues}`);
  }
}

export interface CallOptions {
  token?: string;
  body?: unknown;
}

// Envuelve Supertest: hace la llamada y valida la respuesta contra el registro
export function contract(app: Express) {
  const send = async (method: HttpMethod, url: string, options: CallOptions = {}) => {
    let call = request(app)[method](url);
    if (options.token) call = call.set(...bearer(options.token));
    if (options.body !== undefined) call = call.send(options.body as object);
    const response = await call;
    assertContract({ method, url, status: response.status, contentType: response.type, body: response.body });
    return response;
  };
  return {
    get: (url: string, options?: CallOptions) => send('get', url, options),
    post: (url: string, options?: CallOptions) => send('post', url, options),
    put: (url: string, options?: CallOptions) => send('put', url, options),
    patch: (url: string, options?: CallOptions) => send('patch', url, options),
    delete: (url: string, options?: CallOptions) => send('delete', url, options),
  };
}
