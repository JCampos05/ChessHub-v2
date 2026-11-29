import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { assertContract, contract, findOperation, omitted } from '../helpers/contract.js';
import { uniqueEmail, VALID_PASSWORD } from '../helpers/auth.js';
import { prisma, resetDb } from '../helpers/db.js';

const app = createApp();
const api = contract(app);

const VALID_HEALTH = { status: 'ok', timestamp: '2026-01-15T16:30:00.000Z', uptime: 12, database: 'up', redis: 'disabled' };
const VALID_META = { page: 1, limit: 20, total: 0, totalPages: 1 };

describe('[RNF-13] el contrato detecta respuestas que no cumplen lo documentado', () => {
  it('una respuesta que cumple el esquema pasa', () => {
    expect(() =>
      assertContract({ method: 'get', url: '/api/v1/health', status: 200, contentType: 'application/json', body: VALID_HEALTH }),
    ).not.toThrow();
  });

  it('un campo declarado que falta hace fallar con el nombre de la operación', () => {
    const sinCampo: Record<string, unknown> = { ...VALID_HEALTH };
    delete sinCampo['database'];
    expect(() =>
      assertContract({ method: 'get', url: '/api/v1/health', status: 200, contentType: 'application/json', body: sinCampo }),
    ).toThrow(/Contrato incumplido en GET \/health \(200\): database/);
  });

  it('un tipo distinto hace fallar con el nombre de la operación', () => {
    expect(() =>
      assertContract({
        method: 'get',
        url: '/health',
        status: 200,
        contentType: 'application/json',
        body: { ...VALID_HEALTH, uptime: 'mucho' },
      }),
    ).toThrow(/Contrato incumplido en GET \/health \(200\): uptime/);
  });

  it('un alias en inglés se valida contra la operación en español', () => {
    expect(findOperation('get', '/api/v1/categories')?.path).toBe('/categorias');
    expect(findOperation('get', '/api/v1/tournaments/0192f7b8-6d3e-7c1a-9b2f-3a4c5d6e7f80/status-history')?.path).toBe(
      '/torneos/:id/historial-estados',
    );
    expect(() =>
      assertContract({ method: 'get', url: '/api/v1/categories', status: 200, contentType: 'application/json', body: { data: [] } }),
    ).toThrow(/Contrato incumplido en GET \/categorias \(200\): meta/);
    expect(() =>
      assertContract({
        method: 'get',
        url: '/api/v1/categories?page=1',
        status: 200,
        contentType: 'application/json',
        body: { data: [], meta: VALID_META },
      }),
    ).not.toThrow();
  });

  it('las rutas fijas ganan a las que llevan parámetro', () => {
    expect(findOperation('get', '/api/v1/partidas/pendientes')?.path).toBe('/partidas/pendientes');
    expect(findOperation('get', '/api/v1/partidas/0192f7b8-6d3e-7c1a-9b2f-3a4c5d6e7f80')?.path).toBe('/partidas/:id');
  });

  it('una ruta sin documentar o un código no declarado hacen fallar', () => {
    expect(() =>
      assertContract({ method: 'get', url: '/api/v1/inventada', status: 200, contentType: 'application/json', body: {} }),
    ).toThrow(/no está documentada/);
    expect(() =>
      assertContract({ method: 'get', url: '/api/v1/health', status: 202, contentType: 'application/json', body: {} }),
    ).toThrow(/no lo declara/);
  });

  it('las respuestas de error no se validan y las descargas se omiten explícitamente', () => {
    expect(() =>
      assertContract({ method: 'get', url: '/api/v1/categorias', status: 401, contentType: 'application/json', body: {} }),
    ).not.toThrow();
    assertContract({ method: 'get', url: '/api/v1/reportes/exportar/pdf', status: 200, contentType: 'application/pdf', body: {} });
    expect(omitted.get('GET /reportes/exportar/pdf')).toBe('descarga binaria');
  });
});

describe('[RNF-13] el contrato se cumple en las rutas reales', () => {
  beforeEach(resetDb);
  afterAll(async () => {
    // Lista lo que no se pudo validar para que la omisión quede a la vista
    console.info(
      `Rutas omitidas del contrato (${omitted.size}): ${[...omitted].map(([ruta, motivo]) => `${ruta} (${motivo})`).join('; ')}`,
    );
    await prisma.$disconnect();
  });

  it('salud y raíz cumplen su esquema, con y sin prefijo', async () => {
    for (const url of ['/health', '/api/v1/health', '/']) {
      const response = await api.get(url);
      expect(response.status, url).toBe(200);
    }
  });

  it('la documentación se omite explícitamente', async () => {
    await api.get('/api/docs-json');
    expect(omitted.get('GET /api/docs-json')).toBeDefined();
  });

  it('autenticación: registro, ingreso, sesión, renovación por alias y cierre cumplen su esquema', async () => {
    const email = uniqueEmail('contrato');
    const registro = await api.post('/api/v1/auth/register', {
      body: { email, password: VALID_PASSWORD, fullName: 'Persona de Prueba' },
    });
    expect(registro.status).toBe(201);

    const ingreso = await api.post('/api/v1/auth/login', { body: { email, password: VALID_PASSWORD } });
    expect(ingreso.status).toBe(200);
    const { token, refreshToken } = ingreso.body as { token: string; refreshToken: string };

    expect((await api.get('/api/v1/auth/me', { token })).status).toBe(200);
    const renovado = await api.post('/api/v1/auth/refresh', { body: { refreshToken } });
    expect(renovado.status).toBe(200);
    const nuevo = renovado.body as { token: string };
    expect((await api.post('/api/v1/auth/logout', { token: nuevo.token })).status).toBe(200);
  });

  it('un listado por alias en inglés cumple el esquema del listado en español', async () => {
    const email = uniqueEmail('alias');
    await api.post('/api/v1/auth/register', { body: { email, password: VALID_PASSWORD, fullName: 'Persona de Prueba' } });
    const { body } = await api.post('/api/v1/auth/login', { body: { email, password: VALID_PASSWORD } });
    const token = (body as { token: string }).token;
    for (const url of ['/api/v1/categories', '/api/v1/players', '/api/v1/tournaments', '/api/v1/notifications']) {
      expect((await api.get(url, { token })).status, url).toBe(200);
    }
  });
});
