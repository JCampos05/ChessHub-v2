import type { Prisma } from '../../generated/prisma/client.js';

// Transacción de Prisma que reciben los repositorios. El candado del torneo lo toma la unidad de trabajo
export type Tx = Prisma.TransactionClient;
