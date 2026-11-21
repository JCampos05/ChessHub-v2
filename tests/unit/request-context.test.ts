import { describe, expect, it } from 'vitest';
import { getRequestContext, runWithRequestContext } from '../../src/lib/request-context.js';

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

describe('contexto de la petición (RF25, ADR-019)', () => {
  it('[RF25] fuera de una petición el contexto está vacío y no falla', () => {
    expect(getRequestContext()).toEqual({});
    expect(getRequestContext().requestId).toBeUndefined();
  });

  it('[RF25] dentro de la ejecución devuelve los datos indicados', () => {
    runWithRequestContext({ requestId: 'req-1', ip: '10.0.0.1', actorId: 'u1' }, () => {
      expect(getRequestContext()).toEqual({ requestId: 'req-1', ip: '10.0.0.1', actorId: 'u1' });
    });
  });

  it('[RF25] se conserva a través de await, temporizadores y promesas anidadas', async () => {
    await runWithRequestContext({ requestId: 'req-2' }, async () => {
      await pause(5);
      expect(getRequestContext().requestId).toBe('req-2');
      await Promise.all([pause(1), Promise.resolve().then(() => expect(getRequestContext().requestId).toBe('req-2'))]);
      expect(getRequestContext().requestId).toBe('req-2');
    });
  });

  it('[RF25] el contexto no escapa al terminar la ejecución', async () => {
    await runWithRequestContext({ requestId: 'req-3' }, async () => pause(1));

    expect(getRequestContext()).toEqual({});
  });

  it('[RF25] dos ejecuciones simultáneas no mezclan sus contextos', async () => {
    const seen: string[] = [];
    const run = (id: string, delay: number) =>
      runWithRequestContext({ requestId: id }, async () => {
        await pause(delay);
        seen.push(`${id}:${getRequestContext().requestId}`);
        await pause(delay);
        seen.push(`${id}:${getRequestContext().requestId}`);
      });

    await Promise.all([run('a', 6), run('b', 2), run('c', 4)]);

    expect(seen.sort()).toEqual(['a:a', 'a:a', 'b:b', 'b:b', 'c:c', 'c:c']);
  });
});
