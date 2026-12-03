export interface JournaledEvent {
  readonly type: string;
  readonly eventId: string;
  readonly correlationId: string;
  readonly occurredAt: string;
  readonly receivedAt: string;
  readonly source: string;
  readonly data: unknown;
}

export class InMemoryEventJournal {
  private readonly events: JournaledEvent[] = [];

  record(event: Record<string, unknown>, now: () => Date = () => new Date()): JournaledEvent | null {
    if (typeof event.type !== 'string' || typeof event.eventId !== 'string') return null;
    const journaled: JournaledEvent = {
      type: event.type,
      eventId: event.eventId,
      correlationId: typeof event.correlationId === 'string' ? event.correlationId : '',
      occurredAt: typeof event.occurredAt === 'string' ? event.occurredAt : now().toISOString(),
      receivedAt: now().toISOString(),
      source: typeof event.source === 'string' ? event.source : 'unknown',
      data: event.data ?? null,
    };
    this.events.push(journaled);
    return journaled;
  }

  list(filter?: { type?: string; correlationId?: string | readonly string[] }): JournaledEvent[] {
    const allowedCids = filter?.correlationId == null
      ? null
      : typeof filter.correlationId === 'string'
        ? new Set([filter.correlationId])
        : new Set(filter.correlationId);
    return this.events.filter((entry) => {
      if (filter?.type && entry.type !== filter.type) return false;
      if (allowedCids && !allowedCids.has(entry.correlationId)) return false;
      return true;
    });
  }

  clear(): void {
    this.events.length = 0;
  }

  get size(): number {
    return this.events.length;
  }
}
