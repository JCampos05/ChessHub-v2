import type { OperationDef } from '../../../domain/openapi/types.js';
import { auditOperations } from './audit.js';
import { authOperations } from './auth.js';
import { categoryOperations } from './categories.js';
import { eventOperations } from './events.js';
import { gameOperations } from './games.js';
import { healthOperations } from './health.js';
import { notificationOperations } from './notifications.js';
import { pairingOperations } from './pairings.js';
import { playerOperations } from './players.js';
import { ratingOperations } from './ratings.js';
import { registrationOperations } from './registrations.js';
import { reportOperations } from './reports.js';
import { roundOperations } from './rounds.js';
import { tournamentOperations } from './tournaments.js';

// Todas las operaciones documentadas, en el orden en que aparecen en el documento.
export const operations: readonly OperationDef[] = [
  ...authOperations,
  ...playerOperations,
  ...ratingOperations,
  ...categoryOperations,
  ...tournamentOperations,
  ...registrationOperations,
  ...roundOperations,
  ...pairingOperations,
  ...gameOperations,
  ...notificationOperations,
  ...auditOperations,
  ...eventOperations,
  ...reportOperations,
  ...healthOperations,
];

export { TAG_DEFS } from './common.js';
