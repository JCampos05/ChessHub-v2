import SwaggerParser from '@apidevtools/swagger-parser';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createApp } from '../../src/app.js';
import { buildDocument } from '../../src/domain/openapi/build-document.js';
import type { OperationDef } from '../../src/domain/openapi/types.js';
import { prisma } from '../../src/lib/prisma.js';
import { TAG_DEFS } from '../../src/modules/docs/registry/common.js';
import { operations } from '../../src/modules/docs/registry/index.js';

const app = createApp();

afterAll(async () => {
  await prisma.$disconnect();
});

// El validador resuelve referencias en el objeto que recibe: se le pasa una copia
const validar = (documento: unknown) => SwaggerParser.validate(structuredClone(documento) as never);

describe('[RNF-13] validez del documento OpenAPI', () => {
  it('el documento servido por /api/docs-json es válido (referencias y esquemas)', async () => {
    const res = await request(app).get('/api/docs-json').expect(200);
    await expect(validar(res.body)).resolves.toBeDefined();
  });

  it('la prueba detecta un documento roto (referencia que no existe)', async () => {
    const res = await request(app).get('/api/docs-json').expect(200);
    const roto = structuredClone(res.body);
    roto.paths['/auth/login'].post.responses['401'] = { $ref: '#/components/responses/NoExiste' };
    await expect(validar(roto)).rejects.toThrow();
  });

  it('la prueba detecta un documento con estructura inválida', async () => {
    const res = await request(app).get('/api/docs-json').expect(200);
    const roto = structuredClone(res.body);
    delete roto.info;
    await expect(validar(roto)).rejects.toThrow();
  });

  it('sigue siendo válido al agregar operaciones con parámetros, cuerpo y descarga', async () => {
    const extra: OperationDef[] = [
      {
        method: 'put',
        path: '/ejemplo/:id/detalle/:detailId',
        tag: TAG_DEFS[0]!.name,
        summary: 'Operación de prueba',
        params: z.object({ id: z.uuid() }),
        query: z.object({ page: z.coerce.number().int().default(1) }),
        body: z.object({ name: z.string() }),
        responses: [{ status: 200, schema: z.object({ ok: z.boolean() }) }],
        errors: [400, 401, 403, 404, 409],
      },
      {
        method: 'get',
        path: '/ejemplo/descarga',
        tag: TAG_DEFS[0]!.name,
        summary: 'Descarga de prueba',
        responses: [{ status: 200, binary: 'pdf' }],
        errors: [401, 403, 503],
      },
    ];
    const documento = buildDocument([...operations, ...extra], {
      title: 'Prueba',
      description: 'Documento de prueba',
      version: '0.0.1',
      serverUrl: '/api/v1',
      tags: TAG_DEFS,
    });
    await expect(validar(documento)).resolves.toBeDefined();
  });
});
