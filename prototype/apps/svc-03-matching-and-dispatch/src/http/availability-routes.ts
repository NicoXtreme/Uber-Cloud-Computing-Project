import { Router } from 'express';
import type { Request } from 'express';
import { normalizeAvailabilityInput } from '../domain/availability.js';
import { DispatchHttpError, type DispatchResponse } from './errors.js';
import type { AvailabilityStore } from '../infrastructure/redis-availability-store.js';

export interface AvailabilityRoutesDependencies {
  readonly store: AvailabilityStore;
  readonly ttlSeconds?: number;
  readonly isEligible?: (driverId: string) => Promise<boolean>;
}

function asString(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return value[0] ?? '';
  return value ?? '';
}

export function createAvailabilityRouter(deps: AvailabilityRoutesDependencies): Router {
  const router = Router();
  const ttlSeconds = deps.ttlSeconds ?? 60;

  router.put('/drivers/:driverId/availability', async (request: Request, response: DispatchResponse) => {
    const body = request.body as Record<string, unknown> | undefined;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new DispatchHttpError(400, [{ path: 'body', location: 'body', code: 'INVALID_TYPE', message: 'Body must be an object.' }]);
    }
    const driverId = asString(request.params.driverId);
    const eligible = deps.isEligible ? await deps.isEligible(driverId) : true;
    const normalized = normalizeAvailabilityInput({
      driverId,
      available: body.available as boolean,
      location: body.location,
      eligible,
    });

    if (!normalized.available) {
      const record = await deps.store.setUnavailable(normalized.driverId);
      response.status(200).json({ available: record.available });
      return;
    }

    const record = await deps.store.setAvailable(normalized.driverId, normalized.location!, ttlSeconds);
    response.status(200).json({ available: record.available, location: record.location });
  });

  return router;
}