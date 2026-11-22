import { paginate } from '../../shared/pagination.js';
import { toAuditLogDto } from './audit.dto.js';
import { auditRepository } from './audit.repository.js';
import type { ListAuditLogsQuery } from './audit.schemas.js';

export const auditService = {
  async list(query: ListAuditLogsQuery) {
    const { rows, total } = await auditRepository.list(query);
    return paginate(rows.map(toAuditLogDto), query.page, query.limit, total);
  },
};
