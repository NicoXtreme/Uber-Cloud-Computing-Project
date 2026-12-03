import express from 'express';
import { addDispatchTrace, sendDispatchError } from './http/errors.js';
import { createAvailabilityRouter } from './http/availability-routes.js';
import { createMatchingRouter } from './http/matching-routes.js';
import { createOfferRouter } from './http/offer-routes.js';
import type { AvailabilityStore } from './infrastructure/redis-availability-store.js';
import type { OfferStore } from './infrastructure/redis-offer-store.js';

const health = { service: 'svc-03', status: 'ok' };

export interface AppDependencies {
  readonly availabilityStore?: AvailabilityStore;
  readonly offerStore?: OfferStore;
  readonly checkReadiness?: () => Promise<boolean>;
  readonly availabilityTtlSeconds?: number;
  readonly isDriverEligible?: (driverId: string) => Promise<boolean>;
  readonly publishEvent?: (event: unknown) => Promise<void>;
  readonly getRequestContext?: (rideRequestId: string) => Promise<{ riderId: string; correlationId: string; causationId?: string; quoteId?: string } | null>;
  readonly rematch?: (rideRequestId: string, rejectedDriverId: string) => Promise<void>;
}

export function createApp(dependencies: AppDependencies = {}) {
  const app = express();
  app.get(['/health/live'], (_request, response) => { response.json(health); });
  app.get(['/health/ready'], async (_request, response) => {
    if (!dependencies.checkReadiness) { response.json(health); return; }
    try {
      if (await dependencies.checkReadiness()) { response.json(health); return; }
    } catch { /* report unavailable */ }
    response.status(503).json({ service: health.service, status: 'unavailable' });
  });
  app.use(addDispatchTrace);
  app.use(express.json({ limit: '64kb' }));
  if (dependencies.availabilityStore) {
    app.use('/v1', createAvailabilityRouter({
      store: dependencies.availabilityStore,
      ttlSeconds: dependencies.availabilityTtlSeconds,
      isEligible: dependencies.isDriverEligible,
    }));
    app.use('/v1', createMatchingRouter(dependencies.availabilityStore));
  }
  if (dependencies.offerStore) {
    app.use('/v1', createOfferRouter({
      store: dependencies.offerStore,
      publish: dependencies.publishEvent,
      getRequestContext: dependencies.getRequestContext,
      rematch: dependencies.rematch,
    }));
  }
  app.use(sendDispatchError);
  return app;
}

export const app = createApp();
