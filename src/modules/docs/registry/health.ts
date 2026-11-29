import type { OperationDef } from '../../../domain/openapi/types.js';
import { TAG } from './common.js';
import { healthShape, rootShape } from './shapes.js';

export const healthOperations: OperationDef[] = [
  {
    method: 'get',
    path: '/health',
    tag: TAG.health,
    summary: 'Estado del servicio',
    description:
      'Verifica la base de datos y reporta el estado de Redis. Con la base de datos caída responde 503. ' +
      'Está disponible bajo `/api/v1/health` y también en la raíz del servidor como `/health`.',
    public: true,
    servers: [
      { url: '/api/v1', description: 'Prefijo de la API' },
      { url: '/', description: 'Raíz del servidor' },
    ],
    responses: [{ status: 200, description: 'Servicio y base de datos activos', schema: healthShape }],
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
    responses: [{ status: 200, description: 'Nombre del servicio y ruta de salud', schema: rootShape }],
    errors: [],
  },
];
