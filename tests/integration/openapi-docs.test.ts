import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import pkg from '../../package.json' with { type: 'json' };
import { createApp } from '../../src/app.js';
import { buildDocument } from '../../src/domain/openapi/build-document.js';
import { prisma } from '../../src/lib/prisma.js';
import { DOCS_CSP } from '../../src/modules/docs/docs.csp.js';
import { docsService } from '../../src/modules/docs/docs.service.js';

// Se envuelve el constructor real para contar cuántas veces se invoca
vi.mock('../../src/domain/openapi/build-document.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/domain/openapi/build-document.js')>();
  return { ...actual, buildDocument: vi.fn(actual.buildDocument) };
});

const app = createApp();
const build = vi.mocked(buildDocument);

beforeEach(() => {
  docsService.reset();
  build.mockClear();
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe('[RNF-13] GET /api/docs-json y /api/docs.json', () => {
  it('responden 200 application/json con el mismo documento OpenAPI 3.0.3', async () => {
    const a = await request(app).get('/api/docs-json').expect(200);
    const b = await request(app).get('/api/docs.json').expect(200);
    expect(a.headers['content-type']).toMatch(/application\/json/);
    expect(b.headers['content-type']).toMatch(/application\/json/);
    expect(a.body).toEqual(b.body);
    expect(a.body.openapi).toBe('3.0.3');
    expect(a.body.components.securitySchemes.bearerAuth).toMatchObject({ type: 'http', scheme: 'bearer' });
    expect(a.body.servers).toEqual([{ url: '/api/v1', description: 'API versión 1' }]);
  });

  it('la versión del documento es la de package.json', async () => {
    const res = await request(app).get('/api/docs-json').expect(200);
    expect(res.body.info.version).toBe(pkg.version);
  });

  it('son públicas: sin token no responden 401', async () => {
    const res = await request(app).get('/api/docs-json');
    expect(res.status).not.toBe(401);
    expect(res.status).toBe(200);
  });

  it('el documento se construye una sola vez aunque las peticiones lleguen a la vez', async () => {
    const respuestas = await Promise.all([
      request(app).get('/api/docs-json'),
      request(app).get('/api/docs-json'),
      request(app).get('/api/docs.json'),
    ]);
    for (const res of respuestas) expect(res.status).toBe(200);
    expect(build).toHaveBeenCalledTimes(1);

    await request(app).get('/api/docs-json').expect(200);
    expect(build).toHaveBeenCalledTimes(1);
  });

  it('un fallo al construir responde 500 sin traza y la siguiente petición reintenta', async () => {
    build.mockImplementationOnce(() => {
      throw new Error('fallo simulado en /srv/app/secreto.ts');
    });

    const fallida = await request(app).get('/api/docs-json').expect(500);
    expect(fallida.body).toMatchObject({ status: 'error', statusCode: 500, code: 'INTERNAL_ERROR' });
    expect(fallida.text).not.toContain('secreto.ts');
    expect(fallida.text).not.toContain('stack');

    const recuperada = await request(app).get('/api/docs-json').expect(200);
    expect(recuperada.body.openapi).toBe('3.0.3');
    expect(build).toHaveBeenCalledTimes(2);
  });

  it('solo admiten GET: POST responde 404 con el formato de error', async () => {
    const res = await request(app).post('/api/docs-json').send({}).expect(404);
    expect(res.body).toMatchObject({ status: 'error', statusCode: 404 });
  });
});

describe('[RNF-13] GET /api/docs (interfaz)', () => {
  it('con Accept: text/html responde 200 text/html con la interfaz', async () => {
    const res = await request(app).get('/api/docs').set('Accept', 'text/html').expect(200);
    expect(res.headers['content-type']).toMatch(/text\/html/);
    expect(res.text).toContain('swagger-ui');
    expect(res.text).toContain('<base href="/api/docs/">');
  });

  it('con Accept: */* y sin Accept sirve la interfaz', async () => {
    const todo = await request(app).get('/api/docs').set('Accept', '*/*').expect(200);
    expect(todo.headers['content-type']).toMatch(/text\/html/);
    const sin = await request(app).get('/api/docs').expect(200);
    expect(sin.headers['content-type']).toMatch(/text\/html/);
  });

  it('con Accept: application/json responde { status: ok, timestamp } con fecha ISO', async () => {
    const res = await request(app).get('/api/docs').set('Accept', 'application/json').expect(200);
    expect(res.body.status).toBe('ok');
    expect(new Date(res.body.timestamp).toISOString()).toBe(res.body.timestamp);
  });

  it('GET /api/docs/ y los recursos estáticos responden 200', async () => {
    await request(app).get('/api/docs/').set('Accept', 'text/html').expect(200);
    const css = await request(app).get('/api/docs/swagger-ui.css').expect(200);
    expect(css.headers['content-type']).toMatch(/text\/css/);
    const init = await request(app).get('/api/docs/swagger-ui-init.js').expect(200);
    expect(init.text).toContain('/api/docs-json');
  });

  it('es pública: sin token no responde 401', async () => {
    const res = await request(app).get('/api/docs').set('Accept', 'text/html');
    expect(res.status).toBe(200);
  });

  it('solo admite GET: DELETE y POST responden 404', async () => {
    await request(app).delete('/api/docs').expect(404);
    await request(app).post('/api/docs/').send({}).expect(404);
  });

  it('/api/docs tiene su propia política de contenido y el resto conserva la de helmet', async () => {
    const docs = await request(app).get('/api/docs').set('Accept', 'text/html').expect(200);
    expect(docs.headers['content-security-policy']).toBe(DOCS_CSP);
    expect(docs.headers['content-security-policy']).not.toContain('upgrade-insecure-requests');

    const resto = await request(app).get('/api/v1/health');
    expect(resto.headers['content-security-policy']).toBeDefined();
    expect(resto.headers['content-security-policy']).not.toBe(DOCS_CSP);
    expect(resto.headers['content-security-policy']).toContain('upgrade-insecure-requests');
  });
});
