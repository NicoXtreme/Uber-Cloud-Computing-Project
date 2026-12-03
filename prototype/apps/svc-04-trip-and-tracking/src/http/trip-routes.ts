import { json, Router } from 'express';
import type { NextFunction, Request } from 'express';
import { resourceId } from '../domain/trip.js';
import type { TripState, TripTransition } from '../domain/trip.js';
import type { TripRepository } from '../domain/trip-repository.js';
import type { TripTelemetryRepository } from '../domain/trip-telemetry-repository.js';
import { addTripTrace, sendTripError, TripHttpError } from './trip-errors.js';
import type { TripResponse, VerifiedPrincipal } from './trip-errors.js';
import { readCancellation, readDestinationUpdate, readRouteOptions, readTripId, readTripLocation } from './trip-input.js';

export const tripsPath = '/v1/trips';

export type TripRoutesDependencies = Readonly<{
  repository: Pick<TripRepository, 'findById' | 'transition'>;
  telemetryRepository: TripTelemetryRepository;
  verifyBearerToken?: (token: string) => Promise<VerifiedPrincipal | null>;
}>;

function serialize(trip: TripState) {
  return {
    id: trip.id,
    driverId: trip.driverId,
    riderId: trip.riderId,
    status: trip.status,
    destination: trip.destination,
  };
}

function isOwnedByPrincipal(trip: TripState, principal: VerifiedPrincipal): boolean {
  if (principal.role === 'driver') return trip.driverId === principal.subject;
  if (principal.role === 'rider') return trip.riderId === principal.subject;
  return false;
}

export function createTripRouter({ repository, telemetryRepository, verifyBearerToken }: TripRoutesDependencies): Router {
  const router = Router();
  const parseJson = json({ limit: '16kb', strict: false });

  function requireRole(...allowedRoles: readonly string[]) {
    return async (request: Request, response: TripResponse, next: NextFunction): Promise<void> => {
      const token = /^Bearer +([A-Za-z0-9._~+/-]+=*)$/i.exec(request.get('Authorization') ?? '')?.[1];
      const principal = token && verifyBearerToken ? await verifyBearerToken(token) : null;
      if (!principal) throw new TripHttpError(401);

      let subject: string;
      try {
        subject = resourceId(principal.subject, 'subject');
      } catch {
        throw new TripHttpError(401);
      }

      if (!allowedRoles.includes(principal.role)) throw new TripHttpError(403);
      response.locals.principal = { subject, role: principal.role };
      next();
    };
  }

  function requireJson(request: Request, _response: TripResponse, next: NextFunction): void {
    if (!request.is('application/json')) throw new TripHttpError(400);
    next();
  }

  async function loadOwnedTrip(tripId: string, principal: VerifiedPrincipal): Promise<TripState> {
    const trip = await repository.findById(tripId);
    if (!trip || !isOwnedByPrincipal(trip, principal)) {
      throw new TripHttpError(404);
    }
    return trip;
  }

  async function applyTransition(
    tripId: string,
    response: TripResponse,
    change: TripTransition,
  ): Promise<void> {
    const trip = await loadOwnedTrip(tripId, response.locals.principal);
    const updated = await repository.transition(
      trip.id,
      trip.revision,
      change,
      undefined,
      response.locals.trace.correlationId,
    );
    response.status(200).json(serialize(updated));
  }

  const requireDriver = requireRole('driver');
  const requireRiderJson = [requireRole('rider'), requireJson, parseJson] as const;
  const requireParticipantJson = [requireRole('rider', 'driver'), requireJson, parseJson] as const;

  router.use(addTripTrace);

  router.get('/:tripId', requireRole('rider', 'driver'), async (request: Request<{ tripId: string }>, response: TripResponse) => {
    const tripId = readTripId(request.params.tripId);
    const trip = await loadOwnedTrip(tripId, response.locals.principal);
    response.status(200).json(serialize(trip));
  });

  router.post(
    '/:tripId/locations',
    requireDriver,
    requireJson,
    parseJson,
    async (request: Request<{ tripId: string }>, response: TripResponse) => {
      const tripId = readTripId(request.params.tripId);
      const trip = await loadOwnedTrip(tripId, response.locals.principal);
      const location = readTripLocation(request.body);
      await telemetryRepository.record(trip.id, location);
      response.status(204).end();
    },
  );

  router.get(
    '/:tripId/location',
    requireRole('rider', 'driver'),
    async (request: Request<{ tripId: string }>, response: TripResponse) => {
      const tripId = readTripId(request.params.tripId);
      const trip = await loadOwnedTrip(tripId, response.locals.principal);
      const location = await telemetryRepository.latest(trip.id);
      if (!location) throw new TripHttpError(404);
      response.status(200).json(location);
    },
  );

  router.get(
    '/:tripId/route',
    requireRole('rider', 'driver'),
    async (request: Request<{ tripId: string }>, response: TripResponse) => {
      const tripId = readTripId(request.params.tripId);
      const trip = await loadOwnedTrip(tripId, response.locals.principal);
      const { items, nextCursor } = await telemetryRepository.route(trip.id, readRouteOptions(request.query));
      response.status(200).json({ items, page: { nextCursor } });
    },
  );

  router.post(
    '/:tripId/pickup-confirmation',
    requireDriver,
    async (request: Request<{ tripId: string }>, response: TripResponse) => {
      const tripId = readTripId(request.params.tripId);
      await applyTransition(tripId, response, { status: 'in_progress' });
    },
  );

  router.post(
    '/:tripId/complete',
    requireDriver,
    async (request: Request<{ tripId: string }>, response: TripResponse) => {
      const tripId = readTripId(request.params.tripId);
      response.locals.storageFailureStatus = 503;
      await applyTransition(tripId, response, { status: 'completed' });
    },
  );

  router.post(
    '/:tripId/cancel',
    ...requireParticipantJson,
    async (request: Request<{ tripId: string }>, response: TripResponse) => {
      const tripId = readTripId(request.params.tripId);
      const reason = readCancellation(request.body);
      await applyTransition(tripId, response, { status: 'cancelled', reason });
    },
  );

  router.patch(
    '/:tripId/destination',
    ...requireRiderJson,
    async (request: Request<{ tripId: string }>, response: TripResponse) => {
      const tripId = readTripId(request.params.tripId);
      const destination = readDestinationUpdate(request.body);
      await applyTransition(tripId, response, { destination });
    },
  );

  router.use(sendTripError);
  return router;
}
