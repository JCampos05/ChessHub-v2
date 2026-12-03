import { describe, expect, it } from 'vitest';
import { findUnsafeInput, MAX_BODY_DEPTH, queryHasNullByte } from '../../src/shared/unsafe-input.js';

// Entradas que la base de datos no admite: bytes nulos y estructuras demasiado anidadas.

const anidado = (niveles: number): unknown => (niveles === 0 ? 'hoja' : [anidado(niveles - 1)]);

describe('[RNF12-plan][R-SEG-03] findUnsafeInput', () => {
  it('un valor normal, un número, un nulo y un cuerpo ausente no tienen problema', () => {
    expect(findUnsafeInput({ nombre: 'Ana', edad: 9, activo: true, nota: null, lista: ['a', 'b'] })).toBeNull();
    expect(findUnsafeInput(42)).toBeNull();
    expect(findUnsafeInput(null)).toBeNull();
    expect(findUnsafeInput(undefined)).toBeNull();
  });

  it('encuentra un byte nulo en un texto, en una clave y dentro de arreglos, con su ruta', () => {
    expect(findUnsafeInput('a\u0000b')).toEqual({ path: '', reason: 'null-byte' });
    expect(findUnsafeInput({ nombre: 'Ana\u0000' })).toEqual({ path: 'nombre', reason: 'null-byte' });
    expect(findUnsafeInput({ a: { b: ['ok', { c: 'x\u0000' }] } })).toEqual({ path: 'a.b.1.c', reason: 'null-byte' });
    expect(findUnsafeInput({ ['clave\u0000']: 1 })).toEqual({ path: 'clave\u0000', reason: 'null-byte' });
  });

  it('acepta hasta el máximo de niveles y rechaza el siguiente', () => {
    expect(findUnsafeInput(anidado(MAX_BODY_DEPTH - 1))).toBeNull();
    expect(findUnsafeInput(anidado(MAX_BODY_DEPTH + 5))).toMatchObject({ reason: 'too-deep' });
  });

  it('no se desborda con una estructura de miles de niveles', () => {
    expect(findUnsafeInput(anidado(5000))).toMatchObject({ reason: 'too-deep' });
  });
});

describe('[RNF12-plan][R-SEG-03] queryHasNullByte', () => {
  it.each([
    ['/api/v1/jugadores?q=%00', true],
    ['/api/v1/jugadores?q=a%00b', true],
    ['/api/v1/jugadores?q=A%0', false],
    ['/api/v1/jugadores?q=%2500', false],
    ['/api/v1/jugadores?q=ana', false],
    ['/api/v1/jugadores', false],
    ['/api/v1/jugadores/%00', false],
  ])('%s -> %s', (url, esperado) => {
    expect(queryHasNullByte(url)).toBe(esperado);
  });

  it('detecta el carácter nulo literal en la consulta', () => {
    expect(queryHasNullByte('/api/v1/jugadores?q=a\u0000b')).toBe(true);
  });
});
