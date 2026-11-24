import { describe, expect, it } from 'vitest';
import { describeError, handleTaskRequest } from '../../src/lib/worker-protocol.js';
import { workerEntry } from '../../src/lib/worker-path.js';

describe('[RNF02] protocolo de mensajes del hilo', () => {
  const handlers = {
    doble: (payload: unknown) => (payload as number) * 2,
    despues: async (payload: unknown) => `listo ${String(payload)}`,
    falla: () => {
      throw new RangeError('fuera de rango');
    },
    fallaTexto: () => {
      throw 'solo texto';
    },
  };

  it('ejecuta la tarea y devuelve su resultado con el identificador de la solicitud', async () => {
    expect(await handleTaskRequest(handlers, { id: 7, task: 'doble', payload: 21 })).toEqual({
      type: 'result',
      id: 7,
      ok: true,
      result: 42,
    });
  });

  it('espera a las tareas asíncronas', async () => {
    expect(await handleTaskRequest(handlers, { id: 1, task: 'despues', payload: 'x' })).toMatchObject({ ok: true, result: 'listo x' });
  });

  it('un error lanzado por la tarea se informa con su nombre y mensaje', async () => {
    expect(await handleTaskRequest(handlers, { id: 2, task: 'falla', payload: null })).toEqual({
      type: 'result',
      id: 2,
      ok: false,
      error: { name: 'RangeError', message: 'fuera de rango' },
    });
  });

  it('lo que no es un Error se convierte en texto', async () => {
    expect(await handleTaskRequest(handlers, { id: 3, task: 'fallaTexto', payload: null })).toMatchObject({
      ok: false,
      error: { name: 'Error', message: 'solo texto' },
    });
  });

  it('una tarea desconocida es un error claro, no una excepción', async () => {
    expect(await handleTaskRequest(handlers, { id: 4, task: 'nada', payload: null })).toEqual({
      type: 'result',
      id: 4,
      ok: false,
      error: { name: 'UnknownTaskError', message: 'Tarea desconocida: nada' },
    });
  });

  it('los nombres heredados del objeto no cuentan como tareas (toString, constructor)', async () => {
    for (const task of ['toString', 'constructor', '__proto__', 'hasOwnProperty']) {
      expect(await handleTaskRequest(handlers, { id: 5, task, payload: null })).toMatchObject({
        ok: false,
        error: { name: 'UnknownTaskError' },
      });
    }
  });

  it('describeError conserva nombre y mensaje de un Error y convierte lo demás a texto', () => {
    expect(describeError(new TypeError('mal tipo'))).toEqual({ name: 'TypeError', message: 'mal tipo' });
    expect(describeError(404)).toEqual({ name: 'Error', message: '404' });
    expect(describeError(undefined)).toEqual({ name: 'Error', message: 'undefined' });
  });
});

describe('[RNF02] ruta del hilo según el entorno', () => {
  it('desde un módulo .ts (tsx y Vitest) apunta al .ts vecino y pide el cargador de tsx', () => {
    const entry = workerEntry('file:///proyecto/src/modules/reporting/report.compute.ts', 'report.worker');

    expect(entry.file.href).toBe('file:///proyecto/src/modules/reporting/report.worker.ts');
    expect(entry.execArgv).toEqual(['--import', 'tsx']);
  });

  it('desde un módulo compilado (.js en dist/) apunta al .js vecino y no pide nada', () => {
    const entry = workerEntry('file:///app/dist/modules/reporting/report.compute.js', 'report.worker');

    expect(entry.file.href).toBe('file:///app/dist/modules/reporting/report.worker.js');
    expect(entry.execArgv).toEqual([]);
  });

  it('ignora la búsqueda y el fragmento que el cargador pueda agregar a la URL', () => {
    const entry = workerEntry('file:///proyecto/src/a/b.ts?t=123#x', 'otro.worker');

    expect(entry.file.pathname).toBe('/proyecto/src/a/otro.worker.ts');
    expect(entry.execArgv).toEqual(['--import', 'tsx']);
  });
});
