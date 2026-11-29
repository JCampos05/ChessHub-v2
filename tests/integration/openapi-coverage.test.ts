import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { buildRouteInventory, type InventoryRoute } from '../helpers/route-inventory.js';

// Rutas de la documentación: son el único conjunto fuera del documento
const EXCLUDED_PATHS = new Set(['/api/docs', '/api/docs/*', '/api/docs-json', '/api/docs.json']);
const METHODS = ['get', 'post', 'put', 'patch', 'delete'] as const;

interface OperationNode {
  servers?: Array<{ url: string }>;
  'x-aliases'?: string[];
}
interface DocumentNode {
  servers: Array<{ url: string }>;
  paths: Record<string, Partial<Record<(typeof METHODS)[number], OperationNode>>>;
}
interface Documented {
  key: string;
  aliasKeys: string[];
}

const join = (base: string, path: string): string => {
  const prefix = base === '/' ? '' : base.replace(/\/$/, '');
  return `${prefix}${path}`;
};

// Cada operación del documento, con una entrada por servidor en el que está disponible
function documentedOperations(document: DocumentNode): Documented[] {
  const found: Documented[] = [];
  for (const [path, item] of Object.entries(document.paths)) {
    for (const method of METHODS) {
      const operation = item[method];
      if (!operation) continue;
      const verb = method.toUpperCase();
      for (const server of operation.servers ?? document.servers) {
        found.push({
          key: `${verb} ${join(server.url, path)}`,
          aliasKeys: (operation['x-aliases'] ?? []).map((alias) => `${verb} ${join(server.url, alias)}`),
        });
      }
    }
  }
  return found;
}

// Diferencias entre las rutas registradas y el documento; vacío cuando coinciden al 100 %
function coverageGaps(inventory: InventoryRoute[], document: DocumentNode): string[] {
  const registered = inventory.filter((route) => !EXCLUDED_PATHS.has(route.path));
  const documented = documentedOperations(document);
  const documentedKeys = new Set(documented.map((operation) => operation.key));
  const registeredKeys = new Set(registered.map((route) => `${route.method} ${route.path}`));
  const variantsByKey = new Map(registered.map((route) => [`${route.method} ${route.path}`, route.variants]));
  const gaps: string[] = [];

  for (const key of registeredKeys) {
    if (!documentedKeys.has(key)) gaps.push(`Ruta registrada sin documentar: ${key}`);
  }
  for (const operation of documented) {
    if (!registeredKeys.has(operation.key)) {
      gaps.push(`Operación documentada que no existe como ruta: ${operation.key}`);
      continue;
    }
    const variants = variantsByKey.get(operation.key) ?? [];
    for (const aliasKey of operation.aliasKeys) {
      const [verb = '', aliasPath = ''] = aliasKey.split(' ');
      if (!variants.includes(aliasPath)) gaps.push(`Alias que no existe (${verb}): ${aliasPath} en ${operation.key}`);
    }
  }
  return gaps;
}

const app = createApp();
const inventory = buildRouteInventory(app);

async function servedDocument(): Promise<DocumentNode> {
  const response = await request(app).get('/api/docs-json');
  expect(response.status).toBe(200);
  return response.body as DocumentNode;
}

describe('[RNF-13] cobertura del 100 % del documento contra las rutas registradas', () => {
  it('toda ruta registrada está documentada y toda operación documentada existe', async () => {
    expect(coverageGaps(inventory, await servedDocument())).toEqual([]);
  });

  it('cada alias declarado existe realmente como ruta registrada', async () => {
    const document = await servedDocument();
    const conAlias = documentedOperations(document).filter((operation) => operation.aliasKeys.length > 0);
    expect(conAlias.length).toBeGreaterThan(0);
    expect(coverageGaps(inventory, document).filter((gap) => gap.startsWith('Alias'))).toEqual([]);
  });

  it('las únicas exclusiones son las rutas de la documentación', () => {
    const excluidas = inventory.filter((route) => EXCLUDED_PATHS.has(route.path)).map((route) => route.path);
    expect([...new Set(excluidas)].sort()).toEqual(['/api/docs', '/api/docs-json', '/api/docs.json']);
    expect(inventory.filter((route) => route.path.startsWith('/api/docs') && !EXCLUDED_PATHS.has(route.path))).toEqual([]);
  });

  it('una ruta registrada sin documentar hace fallar la prueba', async () => {
    const extra: InventoryRoute = {
      method: 'GET',
      path: '/api/v1/torneos/{id}/ruta-nueva',
      variants: ['/api/v1/torneos/{id}/ruta-nueva'],
    };
    const gaps = coverageGaps([...inventory, extra], await servedDocument());
    expect(gaps).toEqual(['Ruta registrada sin documentar: GET /api/v1/torneos/{id}/ruta-nueva']);
  });

  it('una operación documentada que no existe hace fallar la prueba', async () => {
    const document = await servedDocument();
    const sinEstaRuta = inventory.filter((route) => !(route.method === 'GET' && route.path === '/api/v1/categorias'));
    expect(coverageGaps(sinEstaRuta, document)).toEqual([
      'Operación documentada que no existe como ruta: GET /api/v1/categorias',
    ]);
  });

  it('un alias inventado hace fallar la prueba', async () => {
    const document = await servedDocument();
    const alterado = structuredClone(document);
    alterado.paths['/categorias']!.get!['x-aliases'] = ['/categories', '/inventado'];
    expect(coverageGaps(inventory, alterado)).toEqual([
      'Alias que no existe (GET): /api/v1/inventado en GET /api/v1/categorias',
    ]);
  });

  it('la salud y la raíz se documentan en sus servidores', async () => {
    const claves = documentedOperations(await servedDocument()).map((operation) => operation.key);
    expect(claves).toEqual(expect.arrayContaining(['GET /api/v1/health', 'GET /health', 'GET /']));
  });
});
