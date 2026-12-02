import type { AvailabilityStore } from '../infrastructure/redis-availability-store.js';
import type { OfferStore } from '../infrastructure/redis-offer-store.js';
import { publishLocalEvent } from '../infrastructure/local-events.js';

export interface RideRequestedEvent {
  schemaVersion: string;
  eventId: string;
  eventType: 'RideRequested';
  producer: 'svc-02';
  correlationId: string;
  payload: {
    rideRequestId: string;
    riderId: string;
    pickup: { latitude: number; longitude: number };
    destination: { latitude: number; longitude: number };
    serviceType: 'standard' | 'premium' | 'xl';
    quote?: { quoteId: string };
    requestedAt: string;
  };
}

export interface RideRequestedHandlerDeps {
  readonly availability: AvailabilityStore;
  readonly offers: OfferStore;
  readonly sqs?: any;
  readonly publish?: (event: unknown) => Promise<void>;
  readonly isProcessed?: (eventId: string) => Promise<boolean>;
  readonly markProcessed?: (eventId: string) => Promise<void>;
  readonly offerTtlSeconds?: number;
  readonly searchRadiusKm?: number;
  readonly candidateLimit?: number;
}

export function createRideRequestedHandler(deps: RideRequestedHandlerDeps) {
  const publish = deps.publish ?? (deps.sqs ? (e: unknown) => publishLocalEvent(deps.sqs, e) : async () => undefined);
  const isProcessed = deps.isProcessed ?? (async () => false);
  const markProcessed = deps.markProcessed ?? (async () => undefined);

  return async function handleRideRequested(event: RideRequestedEvent): Promise<{ status: 'duplicate' | 'offered' | 'no_driver'; offerId?: string }> {
    if (event.eventType !== 'RideRequested') return { status: 'duplicate' };
    if (await isProcessed(event.eventId)) return { status: 'duplicate' };

    const candidates = await deps.availability.findNearby(event.payload.pickup, deps.searchRadiusKm ?? 5, deps.candidateLimit ?? 5);
    for (const candidate of candidates) {
      const current = await deps.offers.getCurrentForDriver(candidate.driverId);
      if (current) continue;
      const offerId = `offer_${event.payload.rideRequestId}_${candidate.driverId}`.slice(0, 128);
      await deps.offers.create({
        id: offerId,
        rideRequestId: event.payload.rideRequestId,
        driverId: candidate.driverId,
        ttlSeconds: deps.offerTtlSeconds ?? 30,
      });
      await markProcessed(event.eventId);
      return { status: 'offered', offerId };
    }
    await markProcessed(event.eventId);
    return { status: 'no_driver' };
  };
}