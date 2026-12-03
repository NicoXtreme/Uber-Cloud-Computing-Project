import { Router } from 'express';
import { createHash } from 'node:crypto';
import type { Request } from 'express';
import { DispatchHttpError, type DispatchResponse } from './errors.js';
import type { OfferStore } from '../infrastructure/redis-offer-store.js';
import { buildRideMatchedEvent, createLocalSqs, publishLocalEvent } from '../infrastructure/local-events.js';

function asString(value: string | string[] | undefined): string {
  return Array.isArray(value) ? value[0] ?? '' : value ?? '';
}

export interface OfferRoutesDeps {
  readonly store: OfferStore;
  readonly sqs?: ReturnType<typeof createLocalSqs>;
  readonly publish?: (event: unknown) => Promise<void>;
  readonly getRequestContext?: (rideRequestId: string) => Promise<{ riderId: string; correlationId: string; causationId?: string; quoteId?: string } | null>;
  readonly rematch?: (rideRequestId: string, rejectedDriverId: string) => Promise<void>;
}

export function createOfferRouter(deps: OfferRoutesDeps): Router {
  const router = Router();
  const sqs = deps.sqs;
  const publish = deps.publish ?? (sqs ? (e: unknown) => publishLocalEvent(sqs, e) : async () => undefined);

  router.get('/drivers/:driverId/offers/current', async (request: Request, response: DispatchResponse) => {
    const driverId = asString(request.params.driverId);
    const offer = await deps.store.getCurrentForDriver(driverId);
    if (!offer) throw new DispatchHttpError(404);
    response.status(200).json(offer);
  });

  router.post('/offers/:offerId/accept', async (request: Request, response: DispatchResponse) => {
    const offerId = asString(request.params.offerId);
    const driverId = typeof request.body?.driverId === 'string' ? request.body.driverId : asString(request.query.driverId as string | string[] | undefined);
    if (!driverId) throw new DispatchHttpError(400, [{ path: 'driverId', location: 'body', code: 'REQUIRED', message: 'driverId is required.' }]);
    const offer = await deps.store.accept(offerId, driverId);
    if (deps.getRequestContext) {
      const ctx = await deps.getRequestContext(offer.rideRequestId);
      if (ctx) {
        await publish(buildRideMatchedEvent({
          rideRequestId: offer.rideRequestId,
          riderId: ctx.riderId,
          driverId: offer.driverId,
          offerId: offer.id,
          correlationId: ctx.correlationId,
          causationId: ctx.causationId,
          quoteId: ctx.quoteId,
        }));
      }
    }
    response.status(200).json(offer);
  });

  router.post('/offers/:offerId/reject', async (request: Request, response: DispatchResponse) => {
    const offerId = asString(request.params.offerId);
    const driverId = typeof request.body?.driverId === 'string' ? request.body.driverId : asString(request.query.driverId as string | string[] | undefined);
    if (!driverId) throw new DispatchHttpError(400, [{ path: 'driverId', location: 'body', code: 'REQUIRED', message: 'driverId is required.' }]);
    const offer = await deps.store.reject(offerId, driverId);
    const context = await deps.getRequestContext?.(offer.rideRequestId);
    if (context) {
      await publish({
        version: 1,
        type: 'OfferRejected',
        source: 'svc-03',
        eventId: createHash('sha256').update(offer.id).digest('hex'),
        correlationId: context.correlationId,
        occurredAt: offer.updatedAt,
        data: { requestId: offer.rideRequestId, riderId: context.riderId, driverId: offer.driverId, offerId: offer.id },
      });
      await deps.rematch?.(offer.rideRequestId, offer.driverId);
    }
    response.status(200).json(offer);
  });

  return router;
}
