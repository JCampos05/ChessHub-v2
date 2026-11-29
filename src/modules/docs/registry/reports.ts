import type { OperationDef } from '../../../domain/openapi/types.js';
import {
  aggregateQuerySchema,
  exportQuerySchema,
  standingsQuerySchema,
} from '../../reporting/report.schemas.js';
import { TAG } from './common.js';
import { analyticsShape, balanceShape, standingsShape } from './shapes.js';

const SCOPE_NOTE =
  'Con `torneoId`: 404 si el torneo no existe y 403 `OUT_OF_SCOPE` si no se tiene ámbito sobre él. ' +
  'Sin `torneoId` el resultado se limita a los torneos del ámbito de quien consulta.';

const EXPORT_NOTE =
  'El archivo se genera al momento y se envía en la respuesta: no se guarda en el servidor. ' +
  'El nombre sugerido es `reporte-<tipo>-<AAAA-MM-DD>` con la extensión del formato. ' +
  '`reporte` elige el tipo (`clasificacion`, `analitica` o `balance`; por omisión `clasificacion`) y el balance exige `report:balance`. ' +
  'Si el cálculo supera el tiempo máximo responde 503 `REPORT_TIMEOUT` con `Retry-After`.';

export const reportOperations: OperationDef[] = [
  {
    method: 'get',
    path: '/reportes/clasificacion',
    aliases: ['/reports/standings'],
    tag: TAG.reports,
    summary: 'Clasificación',
    description:
      'Con `torneoId`, la clasificación del torneo; sin él, la lista de torneos con su podio. ' +
      `Las posiciones se calculan a partir de los resultados. ${SCOPE_NOTE}`,
    permission: 'report:read',
    query: standingsQuerySchema,
    responses: [{ status: 200, description: 'Lista paginada `{ data, meta }`', schema: standingsShape }],
    errors: [401, 403, 404, 422],
  },
  {
    method: 'get',
    path: '/reportes/analitica',
    aliases: ['/reports/analytics'],
    tag: TAG.reports,
    summary: 'Analítica',
    description: `Agregados del periodo, sin paginación. ${SCOPE_NOTE}`,
    permission: 'report:read',
    query: aggregateQuerySchema,
    responses: [{ status: 200, description: 'Agregados del periodo', schema: analyticsShape }],
    errors: [401, 403, 404, 422, 503],
  },
  {
    method: 'get',
    path: '/reportes/balance',
    tag: TAG.reports,
    summary: 'Balance financiero',
    description: `Resumen financiero del periodo, sin paginación. Lo pueden ver también las tesorerías. ${SCOPE_NOTE}`,
    permission: 'report:balance',
    query: aggregateQuerySchema,
    responses: [{ status: 200, description: 'Balance del periodo', schema: balanceShape }],
    errors: [401, 403, 404, 422, 503],
  },
  {
    method: 'get',
    path: '/reportes/exportar/excel',
    aliases: ['/reports/export/excel'],
    tag: TAG.reports,
    summary: 'Exportar un reporte a Excel',
    description: `${EXPORT_NOTE} ${SCOPE_NOTE}`,
    permission: 'report:read',
    query: exportQuerySchema,
    responses: [{ status: 200, description: 'Archivo `.xlsx`', binary: 'xlsx' }],
    errors: [401, 403, 404, 422, 503],
  },
  {
    method: 'get',
    path: '/reportes/exportar/pdf',
    aliases: ['/reports/export/pdf'],
    tag: TAG.reports,
    summary: 'Exportar un reporte a PDF',
    description: `${EXPORT_NOTE} ${SCOPE_NOTE}`,
    permission: 'report:read',
    query: exportQuerySchema,
    responses: [{ status: 200, description: 'Archivo `.pdf`', binary: 'pdf' }],
    errors: [401, 403, 404, 422, 503],
  },
];
