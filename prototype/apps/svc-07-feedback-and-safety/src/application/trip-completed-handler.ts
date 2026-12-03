import { randomUUID } from 'node:crypto';
import type { CompletedTripStore } from '../domain/completed-trip-store.js';

const EVENT_SCHEMA_VERSION = '1.0' as const;

export type TripCompletedPayload = Readonly<{
  tripId: string;
  rideRequestId: string;
  riderId: string;
  driverId: string;
  completedAt: string;
  distanceMeters: number;
  durationSeconds: number;
  finalFare: Readonly<{ amountMinor: number; currency: string }>;
  paymentMode: 'card' | 'cash';
}>;

export type SafetyIncidentReportedPayload = Readonly<{
  incidentId: string;
  tripId: string;
  reporterId: string;
  reporterRole: 'rider' | 'driver';
  subjectUserId?: string;
  severity: 'low' | 'medium' | 'high' | 'critical';
  category: string;
  description: string;
  reportedAt: string;
}>;

export type TripCompletedEvent = Readonly<{
  schemaVersion: string;
  eventId: string;
  eventType: 'TripCompleted';
  producer: 'svc-04';
  correlationId: string;
  causationId?: string;
  occurredAt: string;
  payload: TripCompletedPayload;
}>;

export type SafetyIncidentReportedEvent = Readonly<{
  schemaVersion: typeof EVENT_SCHEMA_VERSION;
  eventId: string;
  eventType: 'SafetyIncidentReported';
  producer: 'svc-07';
  correlationId: string;
  causationId?: string;
  occurredAt: string;
  payload: SafetyIncidentReportedPayload;
}>;

export type { CompletedTripStore };

export interface TripCompletedHandlerDeps {
  readonly store: CompletedTripStore;
  readonly isProcessed?: (eventId: string) => Promise<boolean>;
  readonly markProcessed?: (eventId: string) => Promise<void>;
}

export function buildSafetyIncidentReportedEvent(
  incidentId: string,
  tripId: string,
  reporterId: string,
  reporterRole: 'rider' | 'driver',
  category: string,
  description: string,
  correlationId: string,
  causationId?: string,
  now = new Date(),
): SafetyIncidentReportedEvent {
  return {
    schemaVersion: EVENT_SCHEMA_VERSION,
    eventId: randomUUID(),
    eventType: 'SafetyIncidentReported',
    producer: 'svc-07',
    correlationId,
    ...(causationId !== undefined ? { causationId } : {}),
    occurredAt: now.toISOString(),
    payload: {
      incidentId,
      tripId,
      reporterId,
      reporterRole,
      severity: 'low',
      category,
      description,
      reportedAt: now.toISOString(),
    },
  };
}

export function parseTripCompletedEvent(raw: unknown): TripCompletedEvent | null {
  if (
    typeof raw !== 'object' || raw === null || Array.isArray(raw)
  ) return null;
  const e = raw as Record<string, unknown>;
  if (
    e['eventType'] !== 'TripCompleted' ||
    e['producer'] !== 'svc-04' ||
    typeof e['schemaVersion'] !== 'string' ||
    typeof e['eventId'] !== 'string' ||
    typeof e['correlationId'] !== 'string' ||
    typeof e['occurredAt'] !== 'string' ||
    typeof e['payload'] !== 'object' || e['payload'] === null
  ) return null;
  const p = e['payload'] as Record<string, unknown>;
  if (
    typeof p['tripId'] !== 'string' ||
    typeof p['riderId'] !== 'string' ||
    typeof p['driverId'] !== 'string' ||
    typeof p['rideRequestId'] !== 'string' ||
    typeof p['completedAt'] !== 'string'
  ) return null;
  return e as unknown as TripCompletedEvent;
}

export function createTripCompletedHandler(deps: TripCompletedHandlerDeps) {
  const isProcessed = deps.isProcessed ?? (async () => false);
  const markProcessed = deps.markProcessed ?? (async () => undefined);

  return async function handleTripCompleted(
    raw: unknown,
  ): Promise<{ status: 'duplicate' | 'processed' | 'ignored' }> {
    const event = parseTripCompletedEvent(raw);
    if (!event) return { status: 'ignored' };
    if (await isProcessed(event.eventId)) return { status: 'duplicate' };

    await deps.store.markCompleted(
      event.payload.tripId,
      event.payload.riderId,
      event.payload.driverId,
    );
    await markProcessed(event.eventId);
    return { status: 'processed' };
  };
}
