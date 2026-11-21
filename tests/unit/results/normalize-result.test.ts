import { describe, expect, it } from 'vitest';
import { normalizeResult } from '../../../src/domain/results/result.js';

describe('normalizeResult (RF-RES-01, P-49)', () => {
  it.each([
    ['WHITE_WINS', 'WHITE_WINS'],
    ['BLACK_WINS', 'BLACK_WINS'],
    ['DRAW', 'DRAW'],
    ['1-0', 'WHITE_WINS'],
    ['0-1', 'BLACK_WINS'],
    ['1/2-1/2', 'DRAW'],
    ['½-½', 'DRAW'],
    ['blancas', 'WHITE_WINS'],
    ['negras', 'BLACK_WINS'],
    ['tablas', 'DRAW'],
    ['empate', 'DRAW'],
  ])('[RF-RES-01] %s se normaliza a %s', (raw, expected) => {
    expect(normalizeResult(raw)).toBe(expected);
  });

  it('[RF-RES-01] ignora mayúsculas y espacios', () => {
    expect(normalizeResult('  Blancas ')).toBe('WHITE_WINS');
    expect(normalizeResult('white wins')).toBe('WHITE_WINS');
    expect(normalizeResult('Black_Wins')).toBe('BLACK_WINS');
  });

  it.each([['PENDING'], ['pending'], ['GANA'], [''], ['   '], ['2-0'], ['constructor'], ['__proto__']])(
    '[RF-RES-01] rechaza %j',
    (raw) => {
      expect(normalizeResult(raw)).toBeNull();
    },
  );

  it.each([[null], [undefined], [1], [0], [true], [{}], [['1-0']]])('[RF-RES-01] rechaza el valor no textual %j', (raw) => {
    expect(normalizeResult(raw)).toBeNull();
  });
});
