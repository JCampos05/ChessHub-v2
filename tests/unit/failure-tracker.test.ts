import { describe, expect, it } from 'vitest';
import { createFailureTracker } from '../../src/domain/security/failure-tracker.js';

// Contador de fallos de acceso: umbral, bloqueo, vencimiento y tope de memoria.

const MINUTE = 60_000;

function build(capacity = 100) {
  const clock = { now: 1_000_000 };
  const tracker = createFailureTracker({
    maxFailures: 5,
    lockMs: 15 * MINUTE,
    capacity,
    now: () => clock.now,
  });
  return { clock, tracker };
}

function fail(tracker: ReturnType<typeof build>['tracker'], key: string, times: number) {
  let last = tracker.recordFailure(key);
  for (let i = 1; i < times; i += 1) last = tracker.recordFailure(key);
  return last;
}

describe('[RNF13-plan][R-SEG-06] contador de fallos de acceso', () => {
  it('los primeros cuatro fallos no bloquean y el quinto sí', () => {
    const { tracker } = build();
    for (let i = 1; i <= 4; i += 1) {
      expect(tracker.recordFailure('a@example.com')).toEqual({ locked: false });
      expect(tracker.isLocked('a@example.com')).toEqual({ locked: false });
    }
    expect(tracker.recordFailure('a@example.com')).toEqual({ locked: true, retryAfterSeconds: 900 });
    expect(tracker.isLocked('a@example.com')).toEqual({ locked: true, retryAfterSeconds: 900 });
  });

  it('una clave sin fallos no está bloqueada', () => {
    const { tracker } = build();
    expect(tracker.isLocked('nadie@example.com')).toEqual({ locked: false });
  });

  it('el tiempo restante baja con el reloj y siempre es un entero', () => {
    const { clock, tracker } = build();
    fail(tracker, 'a@example.com', 5);
    clock.now += 10 * MINUTE + 500;
    const status = tracker.isLocked('a@example.com');
    // Quedan 299,5 s y se redondea hacia arriba
    expect(status).toEqual({ locked: true, retryAfterSeconds: 300 });
    clock.now += 4 * MINUTE;
    // Quedan 59,5 s
    expect(tracker.isLocked('a@example.com')).toEqual({ locked: true, retryAfterSeconds: 60 });
  });

  it('el bloqueo vence y el conteo empieza de cero', () => {
    const { clock, tracker } = build();
    fail(tracker, 'a@example.com', 5);
    clock.now += 15 * MINUTE;
    expect(tracker.isLocked('a@example.com')).toEqual({ locked: false });
    // Después de vencer hacen falta otros cinco fallos, no uno
    for (let i = 1; i <= 4; i += 1) expect(tracker.recordFailure('a@example.com').locked).toBe(false);
    expect(tracker.recordFailure('a@example.com').locked).toBe(true);
  });

  it('un fallo durante el bloqueo no lo alarga', () => {
    const { clock, tracker } = build();
    fail(tracker, 'a@example.com', 5);
    clock.now += 5 * MINUTE;
    expect(tracker.recordFailure('a@example.com')).toEqual({ locked: true, retryAfterSeconds: 600 });
    clock.now += 10 * MINUTE;
    expect(tracker.isLocked('a@example.com')).toEqual({ locked: false });
  });

  it('los fallos viejos se olvidan: sin nuevos fallos el conteo vence', () => {
    const { clock, tracker } = build();
    fail(tracker, 'a@example.com', 4);
    clock.now += 15 * MINUTE;
    // El quinto fallo ya no completa el umbral porque los cuatro anteriores vencieron
    expect(tracker.recordFailure('a@example.com')).toEqual({ locked: false });
  });

  it('reset borra los fallos y el bloqueo', () => {
    const { tracker } = build();
    fail(tracker, 'a@example.com', 5);
    tracker.reset('a@example.com');
    expect(tracker.isLocked('a@example.com')).toEqual({ locked: false });
    expect(tracker.recordFailure('a@example.com')).toEqual({ locked: false });
  });

  it('reset de una clave desconocida no falla', () => {
    const { tracker } = build();
    expect(() => tracker.reset('nadie@example.com')).not.toThrow();
  });

  it('las claves son independientes', () => {
    const { tracker } = build();
    fail(tracker, 'a@example.com', 5);
    expect(tracker.isLocked('a@example.com').locked).toBe(true);
    expect(tracker.isLocked('b@example.com').locked).toBe(false);
    expect(tracker.recordFailure('b@example.com')).toEqual({ locked: false });
  });

  it('respeta la capacidad: la clave más vieja sale y la memoria no crece', () => {
    const { tracker } = build(3);
    fail(tracker, 'vieja@example.com', 5);
    expect(tracker.isLocked('vieja@example.com').locked).toBe(true);
    // Tres claves nuevas desplazan a la más vieja
    tracker.recordFailure('x1@example.com');
    tracker.recordFailure('x2@example.com');
    tracker.recordFailure('x3@example.com');
    expect(tracker.isLocked('vieja@example.com').locked).toBe(false);
  });

  it('rechaza un máximo de fallos inválido', () => {
    expect(() => createFailureTracker({ maxFailures: 0, lockMs: MINUTE, capacity: 10 })).toThrow(RangeError);
    expect(() => createFailureTracker({ maxFailures: 1.5, lockMs: MINUTE, capacity: 10 })).toThrow(RangeError);
  });

  it('usa el reloj real cuando no se inyecta uno', () => {
    const tracker = createFailureTracker({ maxFailures: 2, lockMs: MINUTE, capacity: 10 });
    expect(tracker.recordFailure('a@example.com')).toEqual({ locked: false });
    const status = tracker.recordFailure('a@example.com');
    expect(status).toEqual({ locked: true, retryAfterSeconds: 60 });
  });
});
