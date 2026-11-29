import type { OperationDef } from '../../../domain/openapi/types.js';
import { TAG } from './common.js';

export const healthOperations: OperationDef[] = [
  {
    method: 'get',
    path: '/health',
    tag: TAG.health,
    summary: 'Estado del servicio',
    description:
      'Verifica la base de datos y reporta el estado de Redis. Con la base de datos caída responde 503. ' +
      'También está disponible en la raíz del servidor como `/health`.',
    public: true,
    responses: [{ status: 200, description: 'Servicio y base de datos activos' }],
    errors: [503],
  },
  {
    method: 'get',
    path: '/',
    tag: TAG.health,
    summary: 'Información básica del servicio',
    description: 'Raíz del servidor (fuera de `/api/v1`): nombre del servicio y ruta de salud.',
    public: true,
    servers: [{ url: '/', description: 'Raíz del servidor' }],
    responses: [{ status: 200 }],
    errors: [],
  },
];
