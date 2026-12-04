import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { errorHandler } from '../../src/middlewares/error-handler.js';
import { createGlobalRateLimiter, createRateLimiter, perProcessLimit } from '../../src/middlewares/rate-limit.js';

// Aplicación mínima con el límite global activo, las dos rutas de salud y una ruta cualquiera
function limitada(limit: number) {
  const app = express();
  app.use(createGlobalRateLimiter(limit, { skipInTest: false }));
  app.all(['/health', '/api/v1/health', '/api/v1/ping', '/api/v1/health/detalle'], (_req, res) => {
    res.json({ ok: true });
  });
  app.use(errorHandler);
  return app;
}

describe('límite global configurable (RNF15-plan, C-18)', () => {
  it('[RNF15-plan] responde 429 con Retry-After al superar el valor configurado', async () => {
    const app = limitada(3);
    for (let i = 0; i < 3; i += 1) await request(app).get('/api/v1/ping').expect(200);

    const res = await request(app).get('/api/v1/ping').expect(429);
    expect(res.body.code).toBe('TOO_MANY_REQUESTS');
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('[RNF15-plan] un valor mayor que el de omisión se respeta', async () => {
    const app = limitada(200);
    for (let i = 0; i < 130; i += 1) await request(app).get('/api/v1/ping').expect(200);
  });

  it('[RNF15-plan] la salud responde con el límite agotado y las demás rutas no', async () => {
    const app = limitada(1);
    await request(app).get('/api/v1/ping').expect(200);
    await request(app).get('/api/v1/ping').expect(429);

    for (const ruta of ['/health', '/api/v1/health', '/api/v1/health/', '/API/V1/HEALTH', '/api/v1/health?x=1']) {
      await request(app).get(ruta).expect(200);
    }
    await request(app).head('/health').expect(200);
    await request(app).get('/api/v1/ping').expect(429);
  });

  it('[RNF15-plan] las consultas de salud no gastan el límite de las demás rutas', async () => {
    const app = limitada(1);
    for (let i = 0; i < 5; i += 1) await request(app).get('/api/v1/health').expect(200);
    await request(app).get('/api/v1/ping').expect(200);
  });

  it('[RNF15-plan] solo la consulta queda exenta: otros métodos y rutas parecidas sí cuentan', async () => {
    const app = limitada(1);
    await request(app).get('/api/v1/ping').expect(200);

    await request(app).post('/api/v1/health').expect(429);
    await request(app).get('/api/v1/health/detalle').expect(429);
  });
});

describe('límite repartido entre procesos (RNF15-plan, C-18)', () => {
  it.each([
    [120, 1, 120],
    [10, 4, 2],
    [120, 4, 30],
    [4, 4, 1],
  ])('[RNF15-plan] con límite %i y %i procesos cada uno admite %i', (limite, procesos, esperado) => {
    expect(perProcessLimit(limite, procesos)).toBe(esperado);
    expect(perProcessLimit(limite, procesos) * procesos).toBeLessThanOrEqual(limite);
  });
});

describe('límite de peticiones (RNF-05, C-18)', () => {
  it('responde 429 con Retry-After al superar el límite', async () => {
    const app = express();
    app.use(createRateLimiter({ windowMs: 60_000, limit: 2, skipInTest: false }));
    app.get('/ping', (_req, res) => {
      res.json({ ok: true });
    });
    app.use(errorHandler);

    await request(app).get('/ping').expect(200);
    await request(app).get('/ping').expect(200);
    const res = await request(app).get('/ping').expect(429);

    expect(res.body.code).toBe('TOO_MANY_REQUESTS');
    expect(res.body.status).toBe('error');
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
  });
});
