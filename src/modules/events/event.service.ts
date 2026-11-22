import { paginate } from '../../shared/pagination.js';
import { toEventDto } from './event.dto.js';
import { eventRepository } from './event.repository.js';
import type { ListEventsQuery } from './event.schemas.js';

export const eventService = {
  async list(query: ListEventsQuery) {
    const { rows, total } = await eventRepository.list(query);
    return paginate(rows.map(toEventDto), query.page, query.limit, total);
  },
};
