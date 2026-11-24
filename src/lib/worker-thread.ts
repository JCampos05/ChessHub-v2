import { parentPort } from 'node:worker_threads';
import { describeError, handleTaskRequest, type TaskHandlers, type TaskRequest, type WorkerMessage } from './worker-protocol.js';

// Punto de entrada de un hilo de trabajo: avisa que está listo y atiende las solicitudes del hilo principal.
// Corre dentro del hilo, donde la cobertura no se mide; la lógica está en worker-protocol.ts
export function serveWorkerTasks(handlers: TaskHandlers): void {
  const port = parentPort;
  if (port === null) throw new Error('serveWorkerTasks solo se usa dentro de un hilo de trabajo');

  port.on('message', (request: TaskRequest) => {
    void handleTaskRequest(handlers, request).then((reply) => {
      try {
        port.postMessage(reply);
      } catch (error) {
        // El resultado no se puede copiar entre hilos: se informa como fallo de la tarea en lugar de colgar la petición
        port.postMessage({ type: 'result', id: request.id, ok: false, error: describeError(error) } satisfies WorkerMessage);
      }
    });
  });
  port.postMessage({ type: 'ready' } satisfies WorkerMessage);
}
