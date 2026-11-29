import express, { Router, type Express } from 'express';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { buildRouteInventory, type InventoryRoute } from '../helpers/route-inventory.js';

const inventory = buildRouteInventory(createApp());

function find(method: string, path: string): InventoryRoute | undefined {
  return inventory.find((route) => route.method === method && route.path === path);
}

describe('[RNF-13] inventario de rutas registradas', () => {
  it('incluye rutas de varios niveles, también las de routers anidados', () => {
    const known: Array<[string, string]> = [
      ['GET', '/api/v1/torneos/{id}'],
      ['PUT', '/api/v1/torneos/{id}/categorias/{categoryId}'],
      ['GET', '/api/v1/jugadores/{id}/ratings'],
      ['POST', '/api/v1/jugadores/{id}/ratings'],
      ['PATCH', '/api/v1/torneos/{id}/inscripciones/{registrationId}/pago'],
      ['GET', '/api/v1/reportes/exportar/excel'],
      ['POST', '/api/v1/auth/login'],
      ['GET', '/health'],
      ['GET', '/'],
    ];
    for (const [method, path] of known) {
      expect(find(method, path), `${method} ${path}`).toBeDefined();
    }
  });

  it('expande los arreglos de rutas y conserva las variantes registradas', () => {
    const route = find('PATCH', '/api/v1/torneos/{id}/estado');
    expect(route?.variants).toEqual(
      expect.arrayContaining(['/api/v1/torneos/{id}/estado', '/api/v1/tournaments/{id}/status']),
    );
    expect(find('POST', '/api/v1/auth/refresh-token')?.variants).toEqual(
      expect.arrayContaining(['/api/v1/auth/refresh-token', '/api/v1/auth/refresh']),
    );
  });

  it('la variante en inglés normaliza a la ruta española y no queda como ruta aparte', () => {
    expect(find('GET', '/api/v1/tournaments/{id}')).toBeUndefined();
    expect(find('GET', '/api/v1/torneos/{id}')?.variants).toEqual(
      expect.arrayContaining(['/api/v1/torneos/{id}', '/api/v1/tournaments/{id}']),
    );
    expect(find('GET', '/api/v1/jugadores/{id}/ratings')?.variants).toContain('/api/v1/players/{id}/ratings');
    expect(find('PATCH', '/api/v1/torneos/{id}/inscripciones/{registrationId}/pago')?.variants).toContain(
      '/api/v1/tournaments/{id}/registrations/{registrationId}/payment',
    );
  });

  it('distingue PUT y PATCH del resultado de una partida', () => {
    expect(find('PUT', '/api/v1/partidas/{id}/resultado')).toBeDefined();
    expect(find('PATCH', '/api/v1/partidas/{id}/resultado')).toBeDefined();
  });

  it('no repite pares método-ruta', () => {
    const keys = inventory.map((route) => `${route.method} ${route.path}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('falla con un mensaje claro si hay un router montado sin prefijo conocido', () => {
    const app = express();
    const stray = Router();
    stray.get('/', (_req, res) => res.end());
    app.use('/api/v1/nuevo', stray);
    expect(() => buildRouteInventory(app)).toThrow(/ROUTER_MOUNTS/);
  });

  it('falla con un mensaje claro si una ruta usa un segmento fuera del diccionario', () => {
    const app = express();
    app.get('/api/v1/torneos/:id/zzz-nuevo', (_req, res) => res.end());
    expect(() => buildRouteInventory(app)).toThrow(/«zzz-nuevo».*diccionario/);
  });

  it('rechaza rutas registradas con `all`', () => {
    // app.all de Express registra un método por vez; el comodín _al` solo lo crea Router().all
    const router = Router();
    router.all('/health', (_req, res) => res.end());
    expect(() => buildRouteInventory({ router } as unknown as Express)).toThrow(/all/);
  });
});
