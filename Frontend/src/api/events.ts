import { apiFetch } from '@/api/client';

export type JournalEventType =
  | 'RideRequested'
  | 'RideMatched'
  | 'NoDriverFound'
  | 'TripStarted'
  | 'TripCompleted'
  | 'TripCancelled'
  | 'PaymentCaptured'
  | 'PaymentFailed'
  | 'SafetyIncidentReported'
  | 'SafetyIncidentResolved';

export type JournalEventSource = 'svc-02' | 'svc-03' | 'svc-04' | 'svc-06' | 'svc-07' | 'svc-08';

export type JournalEvent = {
  type: JournalEventType | string;
  eventId: string;
  correlationId: string;
  occurredAt: string;
  receivedAt: string;
  source: JournalEventSource | string;
  data: Record<string, unknown>;
};

export type ListEventsArgs = {
  correlationIds?: string[];
  type?: JournalEventType | string;
  limit?: number;
  signal?: AbortSignal;
};

export function listEvents({
  correlationIds,
  type,
  limit,
  signal,
}: ListEventsArgs): Promise<{ events: JournalEvent[] }> {
  if (correlationIds && correlationIds.length === 0) {
    return Promise.resolve({ events: [] });
  }
  const params = new URLSearchParams();
  if (correlationIds) {
    for (const cid of correlationIds) params.append('correlationId', cid);
  }
  if (type) params.set('type', type);
  if (typeof limit === 'number') params.set('limit', String(limit));
  const query = params.toString();
  const path = `/api/svc-08/v1/internal/events${query ? `?${query}` : ''}`;
  return apiFetch<{ events: JournalEvent[] }>(path, { signal });
}
