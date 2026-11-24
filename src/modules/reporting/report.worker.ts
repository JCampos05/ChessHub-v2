import { serveWorkerTasks } from '../../lib/worker-thread.js';
import { reportHandlers } from './report.tasks.js';

// Hilo de trabajo de los reportes: corre aparte del servidor, así un cálculo pesado no bloquea las demás peticiones
serveWorkerTasks(reportHandlers);
