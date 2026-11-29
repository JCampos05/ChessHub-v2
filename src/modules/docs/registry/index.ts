import type { OperationDef } from '../../../domain/openapi/types.js';
import { authOperations } from './auth.js';
import { healthOperations } from './health.js';

// Todas las operaciones documentadas, en el orden en que aparecen en el documento.
export const operations: readonly OperationDef[] = [...authOperations, ...healthOperations];

export { TAG_DEFS } from './common.js';
