// Mensajes entre el hilo principal y los hilos de trabajo

// Solicitud: ejecutar una tarea con un dato de entrada
export interface TaskRequest {
  id: number;
  task: string;
  payload: unknown;
}

export interface TaskFailure {
  name: string;
  message: string;
}

export type TaskResult =
  | { type: 'result'; id: number; ok: true; result: unknown }
  | { type: 'result'; id: number; ok: false; error: TaskFailure };

// Lo que el hilo envía al principal: avisa que ya puede recibir trabajo y responde cada solicitud
export type WorkerMessage = { type: 'ready' } | TaskResult;

export type TaskHandler = (payload: unknown) => unknown;
export type TaskHandlers = Readonly<Record<string, TaskHandler>>;

export function describeError(error: unknown): TaskFailure {
  return error instanceof Error ? { name: error.name, message: error.message } : { name: 'Error', message: String(error) };
}

// Ejecuta la tarea pedida. Nunca lanza: un fallo o una tarea desconocida vuelven como respuesta con ok = false
export async function handleTaskRequest(handlers: TaskHandlers, request: TaskRequest): Promise<TaskResult> {
  const { id, task, payload } = request;
  // hasOwn evita que «toString» o «constructor» se tomen por tareas
  const handler = Object.hasOwn(handlers, task) ? handlers[task] : undefined;
  if (handler === undefined) {
    return { type: 'result', id, ok: false, error: { name: 'UnknownTaskError', message: `Tarea desconocida: ${task}` } };
  }
  try {
    return { type: 'result', id, ok: true, result: await handler(payload) };
  } catch (error) {
    return { type: 'result', id, ok: false, error: describeError(error) };
  }
}
