import { Router } from 'express';
import type { Request } from 'express';
import { PricingHttpError, type PricingResponse } from './errors.js';
import { PricingService } from '../domain/pricing-service.js';
import { parseServiceType } from '../domain/pricing.js';

export function createPricingRouter(service: PricingService): Router {
  const router = Router();

  router.get('/estimates', async (request: Request, response: PricingResponse) => {
    const q = request.query;
    const required = ['pickupLat', 'pickupLng', 'destinationLat', 'destinationLng', 'serviceType'] as const;
    for (const key of required) {
      if (q[key] === undefined) {
        throw new PricingHttpError(400, [{ path: key, location: 'query', code: 'REQUIRED', message: `${key} is required.` }]);
      }
    }
    const num = (key: string) => {
      const raw = q[key];
      const value = typeof raw === 'string' ? Number(raw) : NaN;
      if (!Number.isFinite(value)) {
        throw new PricingHttpError(400, [{ path: key, location: 'query', code: 'INVALID_TYPE', message: `${key} must be a number.` }]);
      }
      return value;
    };
    // serviceType validation gives 422 via domain for invalid enum; 400 for missing handled above
    let serviceType;
    try {
      serviceType = parseServiceType(q.serviceType);
    } catch {
      throw new PricingHttpError(422, [{ path: 'serviceType', location: 'query', code: 'INVALID_VALUE', message: 'serviceType is invalid.' }]);
    }

    const estimate = await service.estimate({
      pickupLat: num('pickupLat'),
      pickupLng: num('pickupLng'),
      destinationLat: num('destinationLat'),
      destinationLng: num('destinationLng'),
      serviceType,
    });

    response.status(200).json({
      quoteId: estimate.quoteId,
      fare: estimate.fare,
      etaSeconds: estimate.etaSeconds,
      expiresAt: estimate.expiresAt,
    });
  });

  router.get('/surge', async (request: Request, response: PricingResponse) => {
    const latitude = parseQueryNumber(request, 'latitude');
    const longitude = parseQueryNumber(request, 'longitude');
    const result = await service.getSurge({ latitude, longitude });
    response.status(200).json(result);
  });

  router.get('/geofences/resolve', async (request: Request, response: PricingResponse) => {
    const latitude = parseQueryNumber(request, 'latitude');
    const longitude = parseQueryNumber(request, 'longitude');
    const result = await service.resolveGeofence({ latitude, longitude });
    response.status(200).json(result);
  });

  return router;
}

function parseQueryNumber(request: Request, key: string): number {
  const raw = request.query[key];
  if (raw === undefined) {
    throw new PricingHttpError(400, [{ path: key, location: 'query', code: 'REQUIRED', message: `${key} is required.` }]);
  }
  const value = typeof raw === 'string' ? Number(raw) : NaN;
  if (!Number.isFinite(value)) {
    throw new PricingHttpError(400, [{ path: key, location: 'query', code: 'INVALID_TYPE', message: `${key} must be a number.` }]);
  }
  return value;
}