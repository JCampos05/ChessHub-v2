import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { superviseProcesses, type SupervisorOptions } from '../../src/lib/cluster-supervisor.js';

interface Falso {
  env: Record<string, string>;
  detenido: boolean;
  forzado: boolean;
  salir: () => void;
}

function montar(extra: Partial<SupervisorOptions> = {}) {
  const hijos: Falso[] = [];
  const salidas: number[] = [];
  let ahora = 0;
  const supervisor = superviseProcesses({
    processes: 3,
    workerEnabled: true,
    spawn(env) {
      let avisar: () => void = () => undefined;
      const hijo: Falso = { env, detenido: false, forzado: false, salir: () => avisar() };
      hijos.push(hijo);
      return {
        onExit: (listener) => {
          avisar = listener;
        },
        stop: () => {
          hijo.detenido = true;
        },
        kill: () => {
          hijo.forzado = true;
        },
      };
    },
    onDone: (code) => salidas.push(code),
    now: () => ahora,
    ...extra,
  });
  return { supervisor, hijos, salidas, avanzar: (ms: number) => (ahora += ms) };
}

describe('supervisor de procesos (RNF15-plan)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('[RNF15-plan] crea los procesos pedidos y solo el primero consume colas', () => {
    expect(montar().hijos.map((h) => h.env['WORKER_ENABLED'])).toEqual(['true', 'false', 'false']);
  });

  it('[RNF15-plan] con los consumidores desactivados ninguno los arranca', () => {
    const { hijos } = montar({ workerEnabled: false });

    expect(hijos.every((h) => h.env['WORKER_ENABLED'] === 'false')).toBe(true);
  });

  it('[RNF15-plan] reemplaza al que cae conservando su función', () => {
    const { hijos, salidas } = montar();

    hijos[0]?.salir();
    hijos[2]?.salir();

    expect(hijos).toHaveLength(5);
    expect(hijos[3]?.env['WORKER_ENABLED']).toBe('true');
    expect(hijos[4]?.env['WORKER_ENABLED']).toBe('false');
    expect(salidas).toEqual([]);
  });

  it('[RNF15-plan] al apagar pide el cierre a todos y termina cuando salen', () => {
    const { supervisor, hijos, salidas } = montar();

    supervisor.shutdown();
    supervisor.shutdown();
    expect(hijos.every((h) => h.detenido)).toBe(true);
    hijos[0]?.salir();
    hijos[1]?.salir();
    expect(salidas).toEqual([]);
    hijos[2]?.salir();

    expect(salidas).toEqual([0]);
    expect(hijos).toHaveLength(3);
  });

  it('[RNF15-plan] si no cierran a tiempo, los termina y sale con error', () => {
    const { supervisor, hijos, salidas } = montar({ stopTimeoutMs: 1_000 });

    supervisor.shutdown();
    vi.advanceTimersByTime(1_000);

    expect(hijos.every((h) => h.forzado)).toBe(true);
    expect(salidas).toEqual([1]);
  });

  it('[RNF15-plan] demasiadas caídas seguidas detienen el servicio con error', () => {
    const { hijos, salidas } = montar({ processes: 2, maxRestarts: 2 });

    hijos[0]?.salir();
    hijos[1]?.salir();
    hijos[2]?.salir();

    expect(hijos).toHaveLength(4);
    expect(hijos[3]?.detenido).toBe(true);
    hijos[3]?.salir();
    expect(salidas).toEqual([1]);
  });

  it('[RNF15-plan] las caídas espaciadas no se acumulan', () => {
    const { hijos, salidas, avanzar } = montar({ processes: 1, maxRestarts: 1, restartWindowMs: 100 });

    for (let i = 0; i < 4; i += 1) {
      hijos.at(-1)?.salir();
      avanzar(200);
    }

    expect(hijos).toHaveLength(5);
    expect(salidas).toEqual([]);
  });
});
