import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { prisma } from '../helpers/db.js';

// Auditoría de resiliencia HTTP: cabeceras, tamaño de carga, formato de error y fugas.

const app = createApp();

type Probe = { nombre: string; enviar: () => request.Test };

// Una ruta pública, una protegida, una inexistente y un error de validación
const SONDAS: Probe[] = [
  { nombre: 'pública', enviar: () => request(app).get('/api/v1/health') },
  { nombre: 'protegida sin token', enviar: () => request(app).get('/api/v1/auth/me') },
  { nombre: 'inexistente', enviar: () => request(app).get('/api/v1/no-existe') },
  { nombre: 'validación', enviar: () => request(app).post('/api/v1/auth/register').send({}) },
];

describe('[RNF12-plan][R-SEG-09] cabeceras de seguridad', () => {
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it.each(SONDAS)('la ruta $nombre lleva X-Content-Type-Options: nosniff', async ({ enviar }) => {
    const res = await enviar();
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });

  it.each(SONDAS)('la ruta $nombre lleva X-Frame-Options: DENY', async ({ enviar }) => {
    const res = await enviar();
    expect(res.headers['x-frame-options']).toBe('DENY');
  });

  it.each(SONDAS)('la ruta $nombre no anuncia X-Powered-By', async ({ enviar }) => {
    const res = await enviar();
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  it.each(SONDAS)('la ruta $nombre incluye Strict-Transport-Security', async ({ enviar }) => {
    const res = await enviar();
    expect(res.headers['strict-transport-security']).toBeDefined();
  });

  it('los errores se entregan como application/json', async () => {
    for (const sonda of SONDAS.filter((s) => s.nombre !== 'pública')) {
      const res = await sonda.enviar();
      expect(res.headers['content-type'], sonda.nombre).toMatch(/^application\/json/);
    }
  });

  it('la documentación también lleva DENY y conserva su política de contenido propia', async () => {
    const res = await request(app).get('/api/docs').set('Accept', 'text/html');
    expect(res.status).toBe(200);
    expect(res.headers['x-frame-options']).toBe('DENY');
    expect(res.headers['content-security-policy']).toContain("script-src 'self'");
  });
});
