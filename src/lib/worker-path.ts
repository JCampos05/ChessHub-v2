export interface WorkerEntry {
  file: URL;
  execArgv: string[];
}

// Archivo del hilo, vecino del módulo que lo lanza
export function workerEntry(callerUrl: string, name: string): WorkerEntry {
  const caller = new URL(callerUrl);
  // Un cargador puede agregar búsqueda o fragmento a la URL del módulo; no forman parte de la ruta
  caller.search = '';
  caller.hash = '';
  const isSource = caller.pathname.endsWith('.ts');
  return {
    file: new URL(`./${name}${isSource ? '.ts' : '.js'}`, caller),
    execArgv: isSource ? ['--import', 'tsx'] : [],
  };
}
