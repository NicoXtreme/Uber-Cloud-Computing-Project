import { Router } from 'express';
import type { Request } from 'express';
import { DispatchHttpError, type DispatchResponse } from './errors.js';
import { rankCandidates } from '../domain/matching.js';
import type { AvailabilityStore } from '../infrastructure/redis-availability-store.js';

export function createMatchingRouter(store: AvailabilityStore): Router {
  const router = Router();
  router.get('/candidates', async (request: Request, response: DispatchResponse) => {
    const lat = Number(request.query.latitude);
    const lng = Number(request.query.longitude);
    const radiusKm = request.query.radiusKm !== undefined ? Number(request.query.radiusKm) : undefined;
    const limit = request.query.limit !== undefined ? Number(request.query.limit) : undefined;
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      throw new DispatchHttpError(400, [{ path: 'latitude/longitude', location: 'query', code: 'INVALID_TYPE', message: 'latitude and longitude are required numbers.' }]);
    }
    if (radiusKm !== undefined && (!Number.isFinite(radiusKm) || radiusKm <= 0)) {
      throw new DispatchHttpError(400, [{ path: 'radiusKm', location: 'query', code: 'INVALID_VALUE', message: 'radiusKm must be positive.' }]);
    }
    if (limit !== undefined && (!Number.isInteger(limit) || limit <= 0)) {
      throw new DispatchHttpError(400, [{ path: 'limit', location: 'query', code: 'INVALID_VALUE', message: 'limit must be a positive integer.' }]);
    }
    const candidates = await rankCandidates(store, { latitude: lat, longitude: lng, radiusKm, limit });
    response.status(200).json({ candidates });
  });
  return router;
}