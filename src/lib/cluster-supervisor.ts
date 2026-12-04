// Vigilancia de los procesos que atienden HTTP.

export interface ChildProcessHandle {
  onExit(listener: () => void): void;
  // Pide un cierre ordenado
  stop(): void;
  // Termina sin esperar
  kill(): void;
}

export interface SupervisorOptions {
  processes: number;
  // Si los consumidores de colas deben arrancar; solo lo hacen en el primer proceso
  workerEnabled: boolean;
  spawn(env: Record<string, string>): ChildProcessHandle;
  // Se llama una sola vez, cuando ya no queda ningún proceso
  onDone(exitCode: number): void;
  log?: (message: string) => void;
  now?: () => number;
  maxRestarts?: number;
  restartWindowMs?: number;
  stopTimeoutMs?: number;
}

export function superviseProcesses(options: SupervisorOptions): { shutdown(): void } {
  const { processes, workerEnabled, spawn, onDone } = options;
  const log = options.log ?? (() => undefined);
  const now = options.now ?? Date.now;
  const maxRestarts = options.maxRestarts ?? 5;
  const restartWindowMs = options.restartWindowMs ?? 60_000;
  const stopTimeoutMs = options.stopTimeoutMs ?? 10_000;

  const alive = new Map<number, ChildProcessHandle>();
  let restarts: number[] = [];
  let stopping = false;
  let finished = false;
  let exitCode = 0;
  let forced: NodeJS.Timeout | undefined;

  function finish(code: number): void {
    if (finished) return;
    finished = true;
    clearTimeout(forced);
    onDone(code);
  }

  function launch(slot: number): void {
    const child = spawn({ WORKER_ENABLED: String(workerEnabled && slot === 0) });
    alive.set(slot, child);
    child.onExit(() => handleExit(slot));
  }

  function handleExit(slot: number): void {
    alive.delete(slot);
    if (stopping) {
      if (alive.size === 0) finish(exitCode);
      return;
    }

    const moment = now();
    restarts = [...restarts.filter((previous) => moment - previous < restartWindowMs), moment];
    if (restarts.length > maxRestarts) {
      log('Demasiadas caídas seguidas; se detiene el servicio');
      stopAll(1);
      return;
    }
    log(`Un proceso terminó; se reemplaza el número ${slot + 1}`);
    launch(slot);
  }

  function stopAll(code: number): void {
    if (stopping) return;
    stopping = true;
    exitCode = code;
    if (alive.size === 0) {
      finish(code);
      return;
    }
    forced = setTimeout(() => {
      log('Cierre forzado por tiempo de espera');
      for (const child of alive.values()) child.kill();
      finish(1);
    }, stopTimeoutMs);
    forced.unref();
    for (const child of [...alive.values()]) child.stop();
  }

  for (let slot = 0; slot < processes; slot += 1) launch(slot);

  return { shutdown: () => stopAll(0) };
}
