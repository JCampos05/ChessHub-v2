import { describe, expect, it } from 'vitest';
import { handleTaskRequest } from '../../src/lib/worker-protocol.js';
import { inputRows, reportHandlers, reportTasks, runInline, type ReportTaskName } from '../../src/modules/reporting/report.tasks.js';
import { ANALYTICS_SAMPLE, BALANCE_SAMPLE, ELO_SAMPLE, STANDINGS_SAMPLE, TASK_SAMPLES } from '../helpers/report-samples.js';

const TASKS: ReportTaskName[] = ['standings', 'analytics', 'balance', 'elo'];

describe('[RNF02] tareas de reportes que ejecutan el hilo y la ruta en línea', () => {
  it('cada tarea del registro tiene su manejador en el hilo', () => {
    expect(Object.keys(reportHandlers).sort()).toEqual([...TASKS].sort());
    expect(Object.keys(reportTasks).sort()).toEqual([...TASKS].sort());
  });

  it.each(TASKS)('«%s» da el mismo resultado ejecutada en línea y por el manejador del hilo', async (task) => {
    const inline = runInline(task, TASK_SAMPLES[task] as never);
    const reply = await handleTaskRequest(reportHandlers, { id: 1, task, payload: TASK_SAMPLES[task] });

    expect(reply).toEqual({ type: 'result', id: 1, ok: true, result: inline });
  });

  it('cuenta las filas de entrada de cada tarea', () => {
    expect(inputRows('standings', STANDINGS_SAMPLE)).toBe(STANDINGS_SAMPLE.players.length + STANDINGS_SAMPLE.history.length);
    expect(inputRows('analytics', ANALYTICS_SAMPLE)).toBe(
      ANALYTICS_SAMPLE.players.length + ANALYTICS_SAMPLE.games.length + ANALYTICS_SAMPLE.registrations.length + ANALYTICS_SAMPLE.history.length,
    );
    expect(inputRows('balance', BALANCE_SAMPLE)).toBe(BALANCE_SAMPLE.tournaments.length + BALANCE_SAMPLE.registrations.length);
    expect(inputRows('elo', ELO_SAMPLE)).toBe(ELO_SAMPLE.players.length + ELO_SAMPLE.history.length);
  });

  it('una entrada vacía cuenta cero filas', () => {
    expect(inputRows('standings', { players: [], history: [] })).toBe(0);
    expect(inputRows('analytics', { players: [], games: [], registrations: [], history: [], tournaments: [] })).toBe(0);
    expect(inputRows('balance', { tournaments: [], categories: [], registrations: [] })).toBe(0);
    expect(inputRows('elo', { players: [], history: [] })).toBe(0);
  });

  it('un nombre de tarea desconocido en el hilo es un error claro, no una excepción', async () => {
    const reply = await handleTaskRequest(reportHandlers, { id: 9, task: 'inexistente', payload: {} });

    expect(reply).toMatchObject({ ok: false, error: { name: 'UnknownTaskError', message: 'Tarea desconocida: inexistente' } });
  });
});
