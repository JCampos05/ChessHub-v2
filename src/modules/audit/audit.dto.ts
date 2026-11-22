import type { AuditLog } from '../../generated/prisma/client.js';

export interface AuditLogDto {
  id: string;
  actorId: string | null;
  action: string;
  entityType: string;
  entityId: string;
  before: unknown;
  after: unknown;
  requestId: string | null;
  ipAddress: string | null;
  createdAt: string;
}

export const toAuditLogDto = (row: AuditLog): AuditLogDto => ({
  id: row.id,
  actorId: row.actorId,
  action: row.action,
  entityType: row.entityType,
  entityId: row.entityId,
  before: row.before,
  after: row.after,
  requestId: row.requestId,
  ipAddress: row.ipAddress,
  createdAt: row.createdAt.toISOString(),
});
