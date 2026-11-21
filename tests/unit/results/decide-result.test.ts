import { describe, expect, it } from 'vitest';
import { decideResult, isRoundComplete, type DecideResultInput } from '../../../src/domain/results/result.js';

const base: DecideResultInput = {
  current: 'PENDING',
  incoming: 'WHITE_WINS',
  version: 1,
  roundStatus: 'IN_PROGRESS',
  tournamentFrozen: false,
};

describe('decideResult (RF-RES-01, RF-RES-05)', () => {
  it('[RF-RES-01] aplica el primer resultado sin marcarlo como corrección', () => {
    expect(decideResult(base)).toEqual({ kind: 'APPLY', isCorrection: false });
  });

  it('[RF-RES-05] un resultado distinto sobre uno ya capturado es corrección', () => {
    expect(decideResult({ ...base, current: 'WHITE_WINS', incoming: 'DRAW', version: 2 })).toEqual({
      kind: 'APPLY',
      isCorrection: true,
    });
  });

  it('[RF-RES-05] el mismo resultado no cambia nada (NOOP)', () => {
    expect(decideResult({ ...base, current: 'DRAW', incoming: 'DRAW', version: 2 })).toEqual({ kind: 'NOOP' });
  });

  it.each(['PENDING', 'FINISHED'] as const)('[RN-15] rechaza con la ronda en estado %s', (roundStatus) => {
    expect(decideResult({ ...base, roundStatus })).toEqual({ kind: 'REJECT', code: 'ROUND_NOT_IN_PROGRESS' });
  });

  it('[RN-15] rechaza con el torneo congelado aunque la ronda esté en curso', () => {
    expect(decideResult({ ...base, tournamentFrozen: true })).toEqual({
      kind: 'REJECT',
      code: 'ROUND_NOT_IN_PROGRESS',
    });
  });

  it('[RF-RES-05] una versión distinta es conflicto', () => {
    expect(decideResult({ ...base, version: 3, expectedVersion: 2 })).toEqual({
      kind: 'REJECT',
      code: 'VERSION_CONFLICT',
    });
  });

  it('[RF-RES-05] la versión coincidente permite aplicar', () => {
    expect(decideResult({ ...base, version: 2, expectedVersion: 2 })).toEqual({ kind: 'APPLY', isCorrection: false });
  });

  it('[RF-RES-05] la versión se comprueba antes que el NOOP', () => {
    expect(decideResult({ ...base, current: 'DRAW', incoming: 'DRAW', version: 3, expectedVersion: 2 })).toEqual({
      kind: 'REJECT',
      code: 'VERSION_CONFLICT',
    });
  });

  it('[RN-15] el estado de la ronda se comprueba antes que la versión', () => {
    expect(decideResult({ ...base, roundStatus: 'FINISHED', version: 3, expectedVersion: 2 })).toEqual({
      kind: 'REJECT',
      code: 'ROUND_NOT_IN_PROGRESS',
    });
  });
});

describe('isRoundComplete (RF-RES-08)', () => {
  it('es falso sin mesas con negras', () => {
    expect(isRoundComplete({ pairingsWithBlack: 0, pendingGames: 0 })).toBe(false);
  });

  it('es falso con partidas pendientes', () => {
    expect(isRoundComplete({ pairingsWithBlack: 4, pendingGames: 1 })).toBe(false);
  });

  it('es verdadero con mesas y sin pendientes', () => {
    expect(isRoundComplete({ pairingsWithBlack: 4, pendingGames: 0 })).toBe(true);
  });
});
