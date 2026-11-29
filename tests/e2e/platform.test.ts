import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { prisma } from '../helpers/db.js';

// Comportamiento de la plataforma que no depende del dominio: cabeceras, CORS, límites y formato de errores.

const app = createApp();

// Ningún error debe mostrar trazas, SQL ni rutas de archivo
const LEAKS = /\bat \S+ \(|node_modules|\.ts:\d+|[A-Z]:\\|\/usr\/|SELECT |INSERT |prisma\./i;

function expectErrorFormat(body: Record<string, unknown>, statusCode: number): void {
  expect(body).toMatchObject({ status: 'error', statusCode });
  expect(typeof body['code']).toBe('string');
  expect(typeof body['message']).toBe('string');
  expect(JSON.stringify(body)).not.toMatch(LEAKS);
}

describe('[RNF01][C-16] plataforma', () => {
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('la salud responde 200 sin token', async () => {
    const res = await request(app).get('/api/v1/health');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
  });

  it('la documentación es pública', async () => {
    expect((await request(app).get('/api/docs-json')).status).toBe(200);
    expect((await request(app).get('/api/docs').set('Accept', 'text/html')).status).toBe(200);
  });

  it('las respuestas llevan las cabeceras de helmet y no anuncian el servidor', async () => {
    const res = await request(app).get('/api/v1/health');
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['content-security-policy']).toBeDefined();
    expect(res.headers['x-frame-options']).toBeDefined();
  });

  it('un origen no listado no recibe Access-Control-Allow-Origin', async () => {
    const res = await request(app).get('/api/v1/health').set('Origin', 'https://origen-no-listado.example.org');
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('un cuerpo mayor al límite responde 413 con el formato de error', async () => {
    const res = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'ana.ejemplo@example.com', password: 'x'.repeat(200_000) });
    expect(res.status).toBe(413);
    expect(res.body.code).toBe('PAYLOAD_TOO_LARGE');
    expectErrorFormat(res.body, 413);
  });

  it('un JSON roto responde 400 MALFORMED_JSON', async () => {
    const res = await request(app).post('/api/v1/auth/login').set('Content-Type', 'application/json').send('{"email": ');
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('MALFORMED_JSON');
    expectErrorFormat(res.body, 400);
  });

  it('una ruta desconocida responde 404 con el formato de error', async () => {
    const res = await request(app).get('/api/v1/no-existe');
    expect(res.status).toBe(404);
    expectErrorFormat(res.body, 404);
  });

  it('un token inválido responde 401 sin detalles internos', async () => {
    const res = await request(app).get('/api/v1/auth/me').set('Authorization', 'Bearer no-es-un-token');
    expect(res.status).toBe(401);
    expectErrorFormat(res.body, 401);
  });

  it('una validación fallida responde 400 sin trazas', async () => {
    const res = await request(app).post('/api/v1/auth/login').send({});
    expect(res.status).toBe(400);
    expectErrorFormat(res.body, 400);
  });
});
