import { describe, expect, it } from 'vitest';
import { withAliases } from '../../src/shared/aliases.js';

const mapa = { name: ['nombre'], startDate: ['fechaInicio', 'inicio'] } as const;

describe('[RNF-13] withAliases', () => {
  const normalizar = withAliases(mapa);

  it('copia el alias presente al nombre canónico', () => {
    expect(normalizar({ nombre: 'Open', inicio: '2026-01-01' })).toEqual({
      nombre: 'Open',
      inicio: '2026-01-01',
      name: 'Open',
      startDate: '2026-01-01',
    });
  });

  it('usa el primer alias disponible en el orden declarado', () => {
    expect(normalizar({ fechaInicio: 'a', inicio: 'b' })).toMatchObject({ startDate: 'a' });
  });

  it('conserva el nombre canónico cuando ya viene', () => {
    expect(normalizar({ name: 'Canónico', nombre: 'Alias' })).toMatchObject({ name: 'Canónico' });
  });

  it('no modifica la entrada original', () => {
    const entrada = { nombre: 'Open' };
    normalizar(entrada);
    expect(entrada).toEqual({ nombre: 'Open' });
  });

  it('devuelve tal cual lo que no es un objeto', () => {
    expect(normalizar(null)).toBeNull();
    expect(normalizar('texto')).toBe('texto');
    expect(normalizar(7)).toBe(7);
    expect(normalizar(undefined)).toBeUndefined();
  });

  it('devuelve el mismo arreglo sin tocarlo', () => {
    const lista = [{ nombre: 'x' }];
    expect(normalizar(lista)).toBe(lista);
  });

  it('expone el mapa original en la propiedad aliases', () => {
    expect(normalizar.aliases).toBe(mapa);
  });
});
