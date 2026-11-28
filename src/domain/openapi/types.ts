import type { ZodType } from 'zod';

export type HttpMethod = 'get' | 'post' | 'put' | 'patch' | 'delete';

// Errores que una operación puede declarar; cada uno remite a una respuesta reutilizable.
export type ErrorStatus = 400 | 401 | 403 | 404 | 409 | 422 | 429 | 503;

export type BinaryKind = 'xlsx' | 'pdf';

export interface ResponseDef {
  status: number;
  description?: string;
  // Esquema Zod del cuerpo JSON; sin esquema solo se documenta la descripción.
  schema?: ZodType;
  example?: unknown;
  // Descarga de archivo: el cuerpo se declara binario y con Content-Disposition.
  binary?: BinaryKind;
}

export interface OperationDef {
  method: HttpMethod;
  // Ruta canónica en español, con parámetros al estilo Express (`/torneos/:id`).
  path: string;
  // Rutas completas equivalentes (alias en inglés).
  aliases?: readonly string[];
  tag: string;
  summary: string;
  description?: string;
  // Permiso que exige el servidor; se documenta en `x-permission`.
  permission?: string;
  public?: boolean;
  params?: ZodType;
  query?: ZodType;
  body?: ZodType;
  bodyExample?: unknown;
  responses: readonly ResponseDef[];
  errors: readonly ErrorStatus[];
  // Servidores propios de la operación (p. ej. la raíz `/`, fuera de `/api/v1`).
  servers?: readonly ServerDef[];
}

export interface ServerDef {
  url: string;
  description?: string;
}

export interface TagDef {
  name: string;
  description: string;
}

export interface DocumentInfo {
  title: string;
  description: string;
  version: string;
  serverUrl: string;
  serverDescription?: string;
  tags: readonly TagDef[];
}

export type JsonObject = Record<string, unknown>;
