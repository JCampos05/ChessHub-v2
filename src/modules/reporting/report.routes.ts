import { Router } from 'express';
import { authenticate } from '../../middlewares/authenticate.js';
import { validateQuery } from '../../shared/validate.js';
import { authorizeReport } from './report.access.js';
import { reportController } from './report.controller.js';
import { aggregateQuerySchema, exportQuerySchema, standingsQuerySchema } from './report.schemas.js';

// Se monta en /reportes y en /reports. Orden de comprobaciones: 401, 403 (permiso), 422 (consulta), 404 y 403 de ámbito
export const reportRouter = Router();

reportRouter.use(authenticate);

reportRouter.get(['/clasificacion', '/standings'], authorizeReport('clasificacion'), validateQuery(standingsQuerySchema), reportController.standings);
reportRouter.get(['/analitica', '/analytics'], authorizeReport('analitica'), validateQuery(aggregateQuerySchema), reportController.analytics);
reportRouter.get(['/balance'], authorizeReport('balance'), validateQuery(aggregateQuerySchema), reportController.balance);

// Exportaciones: el permiso depende del reporte pedido (el balance exige report:balance)
reportRouter.get(['/exportar/excel', '/export/excel'], authorizeReport('export'), validateQuery(exportQuerySchema), reportController.exportExcel);
reportRouter.get(['/exportar/pdf', '/export/pdf'], authorizeReport('export'), validateQuery(exportQuerySchema), reportController.exportPdf);
