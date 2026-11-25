import type { RequestHandler } from 'express';
import type { Permission } from '../../domain/permissions/catalog.js';
import { authorize } from '../../middlewares/authorize.js';
import { requestedReportKind, type ReportKind } from './report.schemas.js';

// El balance es financiero y lo ven también las tesorerías; el resto de los reportes, quien tiene report:read
export function reportPermission(kind: ReportKind): Permission {
  return kind === 'balance' ? 'report:balance' : 'report:read';
}

const readAccess = authorize('report:read');
const balanceAccess = authorize('report:balance');

export type ReportRoute = ReportKind | 'export';

// Permiso en el servidor, antes de validar la query.
export function authorizeReport(route: ReportRoute): RequestHandler {
  if (route === 'export') {
    return (req, res, next) => {
      const kind = requestedReportKind(req.query);
      return (kind === 'balance' ? balanceAccess : readAccess)(req, res, next);
    };
  }
  return route === 'balance' ? balanceAccess : readAccess;
}
