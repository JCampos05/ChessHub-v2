import { z } from 'zod';
import { pathParamNames, toOpenApiPath } from './paths.js';
import { toInputJsonSchema, toOutputJsonSchema } from './schema-input.js';
import type { BinaryKind, DocumentInfo, ErrorStatus, JsonObject, OperationDef, ResponseDef } from './types.js';

const JSON_MIME = 'application/json';

const BINARY_MIME: Record<BinaryKind, string> = {
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pdf: 'application/pdf',
};

const SUCCESS_DESCRIPTION: Record<number, string> = {
  200: 'Operación exitosa',
  201: 'Recurso creado',
  202: 'Solicitud aceptada',
  204: 'Sin contenido',
};

// Formato de error de la API 
const errorResponseSchema = z.object({
  status: z.literal('error'),
  statusCode: z.number().int().describe('Código HTTP'),
  code: z.string().describe('Código estable del error, p. ej. VALIDATION_ERROR'),
  message: z.string().describe('Mensaje para la persona usuaria'),
  errors: z
    .array(z.object({ field: z.string(), message: z.string() }))
    .optional()
    .describe('Detalle por campo cuando aplica'),
});

const ERROR_COMPONENTS: Record<ErrorStatus, { name: string; description: string; retryAfter?: boolean }> = {
  400: { name: 'BadRequest', description: 'Petición inválida: el cuerpo no cumple el formato (VALIDATION_ERROR, MALFORMED_JSON)' },
  401: { name: 'Unauthorized', description: 'Falta la sesión o el token no es válido' },
  403: { name: 'Forbidden', description: 'Sin permiso para la operación o fuera del ámbito asignado (FORBIDDEN, OUT_OF_SCOPE)' },
  404: { name: 'NotFound', description: 'El recurso no existe o el identificador está mal formado' },
  409: { name: 'Conflict', description: 'Duplicado o estado incompatible con la operación' },
  422: { name: 'Unprocessable', description: 'Parámetros de consulta inválidos' },
  429: { name: 'TooManyRequests', description: 'Demasiadas peticiones; reintentar tras el tiempo indicado', retryAfter: true },
  503: { name: 'Unavailable', description: 'Servicio no disponible por el momento', retryAfter: true },
};

function errorComponents(): { responses: JsonObject; refs: Record<ErrorStatus, JsonObject> } {
  const responses: JsonObject = {};
  const refs = {} as Record<ErrorStatus, JsonObject>;
  for (const [status, def] of Object.entries(ERROR_COMPONENTS)) {
    const response: JsonObject = {
      description: def.description,
      content: { [JSON_MIME]: { schema: { $ref: '#/components/schemas/ErrorResponse' } } },
    };
    if (def.retryAfter) {
      response.headers = {
        'Retry-After': { description: 'Segundos que conviene esperar', schema: { type: 'integer' } },
      };
    }
    responses[def.name] = response;
    refs[Number(status) as ErrorStatus] = { $ref: `#/components/responses/${def.name}` };
  }
  return { responses, refs };
}

function withoutDescription(schema: unknown): { description?: string; schema: JsonObject } {
  const { description, ...rest } = schema as JsonObject;
  return typeof description === 'string' ? { description, schema: rest } : { schema: rest };
}

function buildParameters(op: OperationDef): JsonObject[] {
  const parameters: JsonObject[] = [];
  const declared = op.params ? toInputJsonSchema(op.params) : undefined;
  const declaredProps = (declared?.properties ?? {}) as Record<string, unknown>;
  for (const name of pathParamNames(op.path)) {
    const { description, schema } = withoutDescription(declaredProps[name] ?? { type: 'string' });
    parameters.push({ name, in: 'path', required: true, ...(description ? { description } : {}), schema });
  }
  if (op.query) {
    const json = toInputJsonSchema(op.query);
    const required = new Set((json.required as string[] | undefined) ?? []);
    for (const [name, prop] of Object.entries((json.properties ?? {}) as Record<string, unknown>)) {
      const { description, schema } = withoutDescription(prop);
      parameters.push({
        name,
        in: 'query',
        required: required.has(name),
        ...(description ? { description } : {}),
        schema,
      });
    }
  }
  return parameters;
}

function buildResponse(response: ResponseDef): JsonObject {
  const description = response.description ?? SUCCESS_DESCRIPTION[response.status] ?? 'Respuesta exitosa';
  if (response.binary) {
    return {
      description,
      headers: {
        'Content-Disposition': {
          description: 'Nombre sugerido del archivo descargado',
          schema: { type: 'string' },
        },
      },
      content: { [BINARY_MIME[response.binary]]: { schema: { type: 'string', format: 'binary' } } },
    };
  }
  if (!response.schema) return { description };
  const media: JsonObject = { schema: toOutputJsonSchema(response.schema) };
  if (response.example !== undefined) media.example = response.example;
  return { description, content: { [JSON_MIME]: media } };
}

function buildOperation(op: OperationDef, refs: Record<ErrorStatus, JsonObject>): JsonObject {
  const operation: JsonObject = {
    tags: [op.tag],
    summary: op.summary,
    security: op.public ? [] : [{ bearerAuth: [] }],
  };
  if (op.description) operation.description = op.description;
  if (op.permission) operation['x-permission'] = op.permission;
  if (op.aliases && op.aliases.length > 0) operation['x-aliases'] = [...op.aliases];
  if (op.servers) operation.servers = op.servers.map((server) => ({ ...server }));

  const parameters = buildParameters(op);
  if (parameters.length > 0) operation.parameters = parameters;

  if (op.body) {
    const media: JsonObject = { schema: toInputJsonSchema(op.body) };
    if (op.bodyExample !== undefined) media.example = op.bodyExample;
    operation.requestBody = { required: true, content: { [JSON_MIME]: media } };
  }

  const responses: JsonObject = {};
  for (const response of op.responses) responses[String(response.status)] = buildResponse(response);
  for (const status of op.errors) responses[String(status)] = refs[status];
  operation.responses = responses;
  return operation;
}

// Arma el documento OpenAPI 3.0.3 a partir del registro de operaciones
export function buildDocument(operations: readonly OperationDef[], info: DocumentInfo): JsonObject {
  const { responses: errorResponses, refs } = errorComponents();
  const paths: Record<string, JsonObject> = {};
  const seen = new Set<string>();

  for (const op of operations) {
    const key = `${op.method.toUpperCase()} ${op.path}`;
    if (seen.has(key)) throw new Error(`Operación duplicada en el registro: ${key}`);
    seen.add(key);
    const openApiPath = toOpenApiPath(op.path);
    (paths[openApiPath] ??= {})[op.method] = buildOperation(op, refs);
  }

  return {
    openapi: '3.0.3',
    info: { title: info.title, description: info.description, version: info.version },
    servers: [
      {
        url: info.serverUrl,
        ...(info.serverDescription ? { description: info.serverDescription } : {}),
      },
    ],
    tags: info.tags.map((tag) => ({ name: tag.name, description: tag.description })),
    paths,
    components: {
      securitySchemes: {
        bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
      },
      schemas: { ErrorResponse: toOutputJsonSchema(errorResponseSchema) },
      responses: errorResponses,
    },
  };
}
