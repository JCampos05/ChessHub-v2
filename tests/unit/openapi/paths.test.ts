import { describe, expect, it } from 'vitest';
import { pathParamNames, toOpenApiPath } from '../../../src/domain/openapi/paths.js';

describe('[RNF-13] toOpenApiPath', () => {
  it('convierte :id en {id}', () => {
    expect(toOpenApiPath('/api/v1/torneos/:id')).toBe('/api/v1/torneos/{id}');
  });

  it('convierte varios parámetros', () => {
    expect(toOpenApiPath('/torneos/:id/categorias/:categoryId')).toBe('/torneos/{id}/categorias/{categoryId}');
  });

  it('deja intacta una ruta sin parámetros', () => {
    expect(toOpenApiPath('/api/v1/health')).toBe('/api/v1/health');
    expect(toOpenApiPath('/')).toBe('/');
  });

  it('no confunde dos puntos literales con un parámetro', () => {
    expect(toOpenApiPath('/recurso:accion')).toBe('/recurso:accion');
    expect(toOpenApiPath('/a/:/b')).toBe('/a/:/b');
    expect(toOpenApiPath('/a/:1x')).toBe('/a/:1x');
  });
});

describe('[RNF-13] pathParamNames', () => {
  it('devuelve los nombres en orden de aparición', () => {
    expect(pathParamNames('/torneos/:id/categorias/:categoryId')).toEqual(['id', 'categoryId']);
  });

  it('devuelve vacío sin parámetros', () => {
    expect(pathParamNames('/api/v1/health')).toEqual([]);
  });

  it('ignora segmentos con dos puntos literales', () => {
    expect(pathParamNames('/recurso:accion/:id')).toEqual(['id']);
  });
});
