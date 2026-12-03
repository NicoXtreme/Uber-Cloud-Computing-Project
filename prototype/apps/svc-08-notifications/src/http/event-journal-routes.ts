import { Router } from 'express';
import type { Request, Response } from 'express';
import type { InMemoryEventJournal } from '../application/event-journal.js';

export function createEventJournalRouter(journal: InMemoryEventJournal): Router {
  const router = Router();
  router.get('/internal/events', (request: Request, response: Response) => {
    const raw = request.query.correlationId;
    let correlationId: string | string[] | undefined;
    if (typeof raw === 'string') {
      correlationId = raw;
    } else if (Array.isArray(raw)) {
      const flat = raw.filter((v): v is string => typeof v === 'string');
      if (flat.length > 0) correlationId = flat;
    }
    const type = typeof request.query.type === 'string' ? request.query.type : undefined;
    response.json({ events: journal.list({ type, correlationId }) });
  });
  return router;
}
