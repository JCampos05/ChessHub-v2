import { describe, expect, it } from 'vitest';
import { nameKey } from '../../src/domain/name-matching/name-key.js';
import { normalizeName } from '../../src/domain/name-matching/normalize.js';

describe('normalizeName (RF-JUG-02)', () => {
  it('quita acentos y pasa a minúsculas', () => {
    expect(normalizeName('Ordoñez')).toBe('ordonez');
    expect(normalizeName('Cruz Urías')).toBe('cruz urias');
  });

  it('colapsa espacios dobles y recorta extremos', () => {
    expect(normalizeName('  Acosta   Araujo  Carlos ')).toBe('acosta araujo carlos');
  });

  it('elimina signos de puntuación', () => {
    expect(normalizeName('Pérez, Juan')).toBe('perez juan');
  });

  it('devuelve cadena vacía si no hay letras', () => {
    expect(normalizeName('  ,, ')).toBe('');
    expect(normalizeName('')).toBe('');
  });

  it('trata apóstrofos y guiones como separadores', () => {
    expect(normalizeName("O'Brien-Smith")).toBe('o brien smith');
  });

  it('quita diéresis y la virgulilla de la eñe pero conserva números', () => {
    expect(normalizeName('Müller Niño 2')).toBe('muller nino 2');
  });

  it('conserva letras de otros alfabetos', () => {
    expect(normalizeName('Карпов')).toBe('карпов');
  });
});

describe('nameKey (RF-JUG-02)', () => {
  it('es igual sin importar el orden de apellidos y nombres', () => {
    expect(nameKey('Cruz Urías Walter')).toBe(nameKey('Walter Cruz Urias'));
  });

  it('distingue nombres distintos', () => {
    expect(nameKey('Cruz Urías Walter')).not.toBe(nameKey('Cruz Urías Walter Oswaldo'));
  });

  it('ignora acentos, mayúsculas y espacios', () => {
    expect(nameKey('ORDOÑEZ  luis')).toBe(nameKey('luis ordonez'));
  });

  it('devuelve cadena vacía cuando el nombre no tiene letras', () => {
    expect(nameKey('')).toBe('');
    expect(nameKey('  ,, ')).toBe('');
  });

  it('ordena las palabras para que la clave no dependa del orden', () => {
    expect(nameKey('Walter Cruz Urias')).toBe('cruz urias walter');
  });

  it('una sola palabra queda igual', () => {
    expect(nameKey('Carlos')).toBe('carlos');
  });

  it('trata la coma y el apóstrofo como espacios: «Pérez, Juan» y «Juan Pérez» coinciden', () => {
    expect(nameKey('Pérez, Juan')).toBe(nameKey('Juan Pérez'));
    expect(nameKey("D'Angelo Marco")).toBe(nameKey('Marco D Angelo'));
  });
});
