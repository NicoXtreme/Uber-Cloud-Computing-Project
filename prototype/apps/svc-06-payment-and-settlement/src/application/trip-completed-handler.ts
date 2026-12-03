import { randomUUID } from 'node:crypto';
import type { PaymentProvider } from '../domain/payment-provider.js';
import { chargeTrip, type PaymentChargeStore } from './charge-trip.js';

export interface TripCompletedEvent {
  readonly version: 1;
  readonly type: 'TripCompleted';
  readonly source: 'svc-04';
  readonly eventId: string;
  readonly correlationId: string;
  readonly occurredAt: string;
  readonly data: {
    readonly tripId: string;
    readonly requestId: string;
    readonly riderId: string;
    readonly driverId: string;
    readonly completedAt: string;
    readonly distanceMeters: number;
    readonly durationSeconds: number;
  };
}

export interface FareConfig {
  readonly baseFareMinor: number;
  readonly ratePerSecondMinor: number;
  readonly currency: string;
}

export interface TripCompletedHandlerDeps {
  readonly provider: PaymentProvider;
  readonly store: PaymentChargeStore;
  readonly fare: FareConfig;
  readonly now?: () => Date;
}

export interface PaymentResultEvent {
  readonly version: 1;
  readonly type: 'PaymentCaptured' | 'PaymentFailed';
  readonly source: 'svc-06';
  readonly eventId: string;
  readonly correlationId: string;
  readonly occurredAt: string;
  readonly data: Record<string, unknown>;
}

export type TripCompletedHandlerResult =
  | { readonly status: 'invalid' }
  | { readonly status: 'processed'; readonly idempotentReplay: boolean; readonly event: PaymentResultEvent };

export function computeFareMinor(durationSeconds: number, config: FareConfig): number {
  if (!Number.isFinite(durationSeconds) || durationSeconds < 0) return config.baseFareMinor;
  return config.baseFareMinor + Math.floor(durationSeconds) * config.ratePerSecondMinor;
}

const declineCode: Record<string, string> = {
  declined: 'provider_declined',
  timeout: 'provider_timeout',
};

export function createTripCompletedHandler(deps: TripCompletedHandlerDeps) {
  const now = deps.now ?? (() => new Date());

  return async function handle(event: TripCompletedEvent): Promise<TripCompletedHandlerResult> {
    if (!event || event.type !== 'TripCompleted' || event.source !== 'svc-04') return { status: 'invalid' };
    const { data } = event;
    if (!data || typeof data.tripId !== 'string' || typeof data.riderId !== 'string') return { status: 'invalid' };
    if (typeof event.eventId !== 'string' || typeof event.correlationId !== 'string') return { status: 'invalid' };

    const amountMinor = computeFareMinor(data.durationSeconds, deps.fare);
    const result = await chargeTrip(
      {
        tripId: data.tripId,
        amount: { amountMinor, currency: deps.fare.currency },
        idempotencyKey: `${data.tripId}:${event.eventId}`,
      },
      { provider: deps.provider, store: deps.store },
    );

    const captured = result.outcome === 'approved';
    const base = {
      version: 1 as const,
      source: 'svc-06' as const,
      eventId: randomUUID(),
      correlationId: event.correlationId,
      occurredAt: now().toISOString(),
    };
    const payment: PaymentResultEvent = captured
      ? { ...base, type: 'PaymentCaptured', data: {
          paymentId: result.order.id,
          tripId: result.order.tripId,
          riderId: data.riderId,
          amount: result.order.amount,
        } }
      : { ...base, type: 'PaymentFailed', data: {
          paymentId: result.order.id,
          tripId: result.order.tripId,
          riderId: data.riderId,
          failureCode: declineCode[result.outcome] ?? 'unknown_failure',
        } };

    return { status: 'processed', idempotentReplay: result.idempotentReplay, event: payment };
  };
}
