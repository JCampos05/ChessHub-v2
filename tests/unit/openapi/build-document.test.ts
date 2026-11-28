import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { buildDocument } from '../../../src/domain/openapi/build-document.js';
import type { DocumentInfo, OperationDef } from '../../../src/domain/openapi/types.js';
import { withAliases } from '../../../src/shared/aliases.js';

type Json = Record<string, any>;

const info: DocumentInfo = {
  title: 'ChessHub API',
  description: 'API de gestión de torneos de ajedrez',
  version: '9.9.9',
  serverUrl: '/api/v1',
  serverDescription: 'Versión 1',
  tags: [
    { name: 'Torneos', description: 'Alta y consulta de torneos' },
    { name: 'Sistema', description: 'Salud del servicio' },
  ],
};

const createBody = z.preprocess(
  withAliases({ name: ['nombre'] }),
  z.object({ name: z.string().min(3), capacity: z.number().int().optional() }),
);

const listQuery = z.object({ page: z.coerce.number().int().optional(), estado: z.string() });

const operations: OperationDef[] = [
  {
    method: 'get',
    path: '/health',
    tag: 'Sistema',
    summary: 'Estado del servicio',
    public: true,
    responses: [{ status: 200, schema: z.object({ status: z.literal('ok') }), example: { status: 'ok' } }],
    errors: [],
    servers: [{ url: '/', description: 'Raíz' }],
  },
  {
    method: 'post',
    path: '/torneos',
    aliases: ['/tournaments'],
    tag: 'Torneos',
    summary: 'Crear torneo',
    description: 'Crea un torneo en borrador.',
    permission: 'tournaments:create',
    body: createBody,
    bodyExample: { name: 'Abierto de otoño' },
    responses: [{ status: 201, schema: z.object({ id: z.uuid(), name: z.string() }) }],
    errors: [400, 401, 403, 409],
  },
  {
    method: 'get',
    path: '/torneos',
    tag: 'Torneos',
    summary: 'Listar torneos',
    permission: 'tournaments:read',
    query: z.preprocess(withAliases({ estado: ['status'] }), listQuery),
    responses: [{ status: 200 }, { status: 206, description: 'Parcial' }, { status: 299 }],
    errors: [401, 403, 422, 429],
  },
  {
    method: 'get',
    path: '/torneos/:id/categorias/:categoryId',
    tag: 'Torneos',
    summary: 'Detalle de categoría',
    params: z.object({ id: z.uuid().describe('Id del torneo') }),
    responses: [{ status: 200 }, { status: 204 }],
    errors: [401, 403, 404, 503],
  },
  {
    method: 'get',
    path: '/reportes/exportar/excel',
    tag: 'Torneos',
    summary: 'Exportar a Excel',
    permission: 'reports:export',
    query: z.string(),
    responses: [{ status: 200, binary: 'xlsx' }],
    errors: [401, 403, 503],
  },
  {
    method: 'get',
    path: '/reportes/exportar/pdf',
    tag: 'Torneos',
    summary: 'Exportar a PDF',
    permission: 'reports:export',
    responses: [{ status: 200, binary: 'pdf' }],
    errors: [401],
  },
];

const doc = buildDocument(operations, info) as Json;

describe('[RNF-13] buildDocument · estructura', () => {
  it('trae la estructura mínima de OpenAPI 3.0.3', () => {
    expect(doc.openapi).toBe('3.0.3');
    expect(doc.info).toEqual({ title: info.title, description: info.description, version: '9.9.9' });
    expect(doc.servers).toEqual([{ url: '/api/v1', description: 'Versión 1' }]);
    expect(doc.tags).toEqual([
      { name: 'Torneos', description: 'Alta y consulta de torneos' },
      { name: 'Sistema', description: 'Salud del servicio' },
    ]);
    expect(Object.keys(doc.paths)).toEqual([
      '/health',
      '/torneos',
      '/torneos/{id}/categorias/{categoryId}',
      '/reportes/exportar/excel',
      '/reportes/exportar/pdf',
    ]);
  });

  it('el servidor sin descripción no la incluye', () => {
    const sin = buildDocument([], { ...info, serverDescription: undefined }) as Json;
    expect(sin.servers).toEqual([{ url: '/api/v1' }]);
    expect(sin.paths).toEqual({});
  });

  it('declara bearerAuth y ErrorResponse', () => {
    expect(doc.components.securitySchemes.bearerAuth).toEqual({ type: 'http', scheme: 'bearer', bearerFormat: 'JWT' });
    const error = doc.components.schemas.ErrorResponse;
    expect(Object.keys(error.properties)).toEqual(['status', 'statusCode', 'code', 'message', 'errors']);
    expect(error.required).toEqual(['status', 'statusCode', 'code', 'message']);
  });

  it('define una respuesta reutilizable por cada error admitido', () => {
    expect(Object.keys(doc.components.responses).sort()).toEqual(
      ['BadRequest', 'Conflict', 'Forbidden', 'NotFound', 'TooManyRequests', 'Unauthorized', 'Unavailable', 'Unprocessable'].sort(),
    );
    expect(doc.components.responses.Unavailable.headers['Retry-After']).toBeDefined();
    expect(doc.components.responses.TooManyRequests.headers['Retry-After']).toBeDefined();
    expect(doc.components.responses.NotFound.headers).toBeUndefined();
  });
});

describe('[RNF-13] buildDocument · seguridad y errores', () => {
  it('una operación pública declara security vacío y una protegida bearerAuth', () => {
    expect(doc.paths['/health'].get.security).toEqual([]);
    expect(doc.paths['/torneos'].post.security).toEqual([{ bearerAuth: [] }]);
  });

  it('cada error declarado referencia su respuesta reutilizable', () => {
    const responses = doc.paths['/torneos'].post.responses;
    expect(responses['400']).toEqual({ $ref: '#/components/responses/BadRequest' });
    expect(responses['401']).toEqual({ $ref: '#/components/responses/Unauthorized' });
    expect(responses['403']).toEqual({ $ref: '#/components/responses/Forbidden' });
    expect(responses['409']).toEqual({ $ref: '#/components/responses/Conflict' });
    expect(doc.paths['/torneos'].get.responses['422']).toEqual({ $ref: '#/components/responses/Unprocessable' });
    expect(doc.paths['/torneos'].get.responses['429']).toEqual({ $ref: '#/components/responses/TooManyRequests' });
    expect(doc.paths['/torneos/{id}/categorias/{categoryId}'].get.responses['404']).toEqual({
      $ref: '#/components/responses/NotFound',
    });
    expect(doc.paths['/torneos/{id}/categorias/{categoryId}'].get.responses['503']).toEqual({
      $ref: '#/components/responses/Unavailable',
    });
  });

  it('x-permission aparece solo con permiso y x-aliases solo con alias', () => {
    expect(doc.paths['/torneos'].post['x-permission']).toBe('tournaments:create');
    expect(doc.paths['/torneos'].post['x-aliases']).toEqual(['/tournaments']);
    expect(doc.paths['/health'].get['x-permission']).toBeUndefined();
    expect(doc.paths['/health'].get['x-aliases']).toBeUndefined();
    expect(doc.paths['/torneos'].get['x-aliases']).toBeUndefined();
  });

  it('la operación puede traer sus propios servidores', () => {
    expect(doc.paths['/health'].get.servers).toEqual([{ url: '/', description: 'Raíz' }]);
    expect(doc.paths['/torneos'].get.servers).toBeUndefined();
  });
});

describe('[RNF-13] buildDocument · parámetros y cuerpos', () => {
  it('declara los parámetros de ruta como obligatorios, con su descripción si la hay', () => {
    const parameters = doc.paths['/torneos/{id}/categorias/{categoryId}'].get.parameters;
    expect(parameters).toHaveLength(2);
    expect(parameters[0]).toMatchObject({
      name: 'id',
      in: 'path',
      required: true,
      description: 'Id del torneo',
      schema: { type: 'string', format: 'uuid' },
    });
    expect(parameters[0].schema.description).toBeUndefined();
    expect(parameters[1]).toEqual({ name: 'categoryId', in: 'path', required: true, schema: { type: 'string' } });
  });

  it('expande la query a parámetros con su obligatoriedad y la mención de alias', () => {
    const parameters = doc.paths['/torneos'].get.parameters as Json[];
    expect(parameters.map((p) => [p.name, p.in, p.required])).toEqual([
      ['page', 'query', false],
      ['estado', 'query', true],
    ]);
    expect(parameters[1]?.description).toContain('`status`');
    expect(parameters[1]?.schema.description).toBeUndefined();
  });

  it('una query sin propiedades no genera parámetros', () => {
    expect(doc.paths['/reportes/exportar/excel'].get.parameters).toBeUndefined();
  });

  it('el cuerpo va como application/json con su ejemplo y los alias de entrada', () => {
    const body = doc.paths['/torneos'].post.requestBody;
    expect(body.required).toBe(true);
    const media = body.content['application/json'];
    expect(media.example).toEqual({ name: 'Abierto de otoño' });
    expect(Object.keys(media.schema.properties)).toEqual(['name', 'capacity']);
    expect(media.schema.required).toEqual(['name']);
    expect(media.schema.properties.name.description).toContain('`nombre`');
  });

  it('un cuerpo sin ejemplo no trae example', () => {
    const sin = buildDocument(
      [{ ...operations[1]!, bodyExample: undefined }],
      info,
    ) as Json;
    expect(sin.paths['/torneos'].post.requestBody.content['application/json'].example).toBeUndefined();
  });
});

describe('[RNF-13] buildDocument · respuestas 2xx', () => {
  it('con esquema declara el contenido JSON y el ejemplo', () => {
    const ok = doc.paths['/health'].get.responses['200'];
    expect(ok.description).toBe('Operación exitosa');
    expect(ok.content['application/json'].example).toEqual({ status: 'ok' });
    expect(ok.content['application/json'].schema.properties.status.enum).toEqual(['ok']);
  });

  it('sin ejemplo no trae example y sin esquema solo trae la descripción', () => {
    const creado = doc.paths['/torneos'].post.responses['201'];
    expect(creado.description).toBe('Recurso creado');
    expect(creado.content['application/json'].example).toBeUndefined();
    expect(doc.paths['/torneos'].get.responses['200']).toEqual({ description: 'Operación exitosa' });
  });

  it('usa la descripción indicada o una genérica', () => {
    const responses = doc.paths['/torneos'].get.responses;
    expect(responses['206'].description).toBe('Parcial');
    expect(responses['299'].description).toBe('Respuesta exitosa');
    expect(doc.paths['/torneos/{id}/categorias/{categoryId}'].get.responses['204'].description).toBe('Sin contenido');
  });

  it('una respuesta binaria declara format binary y Content-Disposition', () => {
    const xlsx = doc.paths['/reportes/exportar/excel'].get.responses['200'];
    expect(xlsx.content['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'].schema).toEqual({
      type: 'string',
      format: 'binary',
    });
    expect(xlsx.headers['Content-Disposition']).toBeDefined();
    const pdf = doc.paths['/reportes/exportar/pdf'].get.responses['200'];
    expect(pdf.content['application/pdf'].schema).toEqual({ type: 'string', format: 'binary' });
    expect(pdf.headers['Content-Disposition']).toBeDefined();
  });
});

describe('[RNF-13] buildDocument · determinismo y validaciones', () => {
  it('construir dos veces da el mismo documento', () => {
    expect(JSON.stringify(buildDocument(operations, info))).toBe(JSON.stringify(buildDocument(operations, info)));
  });

  it('un método y ruta repetidos lanzan un error que dice cuál', () => {
    const repetida = [operations[0]!, { ...operations[0]!, summary: 'Otra' }];
    expect(() => buildDocument(repetida, info)).toThrow('Operación duplicada en el registro: GET /health');
  });

  it('el mismo path con distinto método no es duplicado', () => {
    expect(() => buildDocument([operations[1]!, operations[2]!], info)).not.toThrow();
  });

  it('[C-15] el documento no contiene correos, teléfonos, nacimientos ni documentos', () => {
    const text = JSON.stringify(doc);
    expect(text).not.toMatch(/[\w.+-]+@[\w-]+\.[\w.]+/);
    expect(text).not.toMatch(/\b\d{10}\b/);
    expect(text).not.toMatch(/\b(19|20)\d{2}-\d{2}-\d{2}\b/);
    expect(text).not.toMatch(/\b[A-Z]{4}\d{6}[A-Z0-9]{8}\b/);
  });
});
