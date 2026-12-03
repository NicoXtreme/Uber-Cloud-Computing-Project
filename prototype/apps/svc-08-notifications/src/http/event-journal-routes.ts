import { Router } from 'express';
import type { Request, Response } from 'express';
import type { InMemoryEventJournal } from '../application/event-journal.js';

export function createEventJournalRouter(journal: InMemoryEventJournal): Router {
  const router = Router();
  router.get('/internal/events', (request: Request, response: Response) => {
    const correlationId = typeof request.query.correlationId === 'string' ? request.query.correlationId : undefined;
    const type = typeof request.query.type === 'string' ? request.query.type : undefined;
    response.json({ events: journal.list({ type, correlationId }) });
  });
  return router;
}
