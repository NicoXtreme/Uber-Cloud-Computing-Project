import { Router } from 'express';
import type { Request } from 'express';
import { DispatchHttpError, type DispatchResponse } from './errors.js';
import type { OfferStore } from '../infrastructure/redis-offer-store.js';

function asString(value: string | string[] | undefined): string {
  return Array.isArray(value) ? value[0] ?? '' : value ?? '';
}

export function createOfferRouter(store: OfferStore): Router {
  const router = Router();

  router.get('/drivers/:driverId/offers/current', async (request: Request, response: DispatchResponse) => {
    const driverId = asString(request.params.driverId);
    const offer = await store.getCurrentForDriver(driverId);
    if (!offer) throw new DispatchHttpError(404);
    response.status(200).json(offer);
  });

  router.post('/offers/:offerId/accept', async (request: Request, response: DispatchResponse) => {
    const offerId = asString(request.params.offerId);
    const driverId = typeof request.body?.driverId === 'string' ? request.body.driverId : asString(request.query.driverId as any);
    if (!driverId) throw new DispatchHttpError(400, [{ path: 'driverId', location: 'body', code: 'REQUIRED', message: 'driverId is required.' }]);
    const offer = await store.accept(offerId, driverId);
    response.status(200).json(offer);
  });

  router.post('/offers/:offerId/reject', async (request: Request, response: DispatchResponse) => {
    const offerId = asString(request.params.offerId);
    const driverId = typeof request.body?.driverId === 'string' ? request.body.driverId : asString(request.query.driverId as any);
    if (!driverId) throw new DispatchHttpError(400, [{ path: 'driverId', location: 'body', code: 'REQUIRED', message: 'driverId is required.' }]);
    const offer = await store.reject(offerId, driverId);
    response.status(200).json(offer);
  });

  return router;
}