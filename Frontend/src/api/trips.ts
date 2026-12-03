import { ApiError, apiFetch } from '@/api/client';
import type { GeoPoint } from '@/api/rides';

export type TripStatus =
  | 'en_route_to_pickup'
  | 'in_progress'
  | 'completed'
  | 'cancelled';

export type Trip = {
  id: string;
  rideRequestId?: string;
  riderId: string;
  driverId: string;
  status: TripStatus;
  pickup?: GeoPoint;
  destination?: GeoPoint;
  createdAt?: string;
  updatedAt?: string;
  revision?: number;
};

export type TripLocationSample = {
  position: GeoPoint;
  recordedAt: string;
};

export async function getTripById(args: {
  tripId: string;
  token: string;
  signal?: AbortSignal;
}): Promise<Trip | null> {
  try {
    return await apiFetch<Trip>(`/api/svc-04/v1/trips/${encodeURIComponent(args.tripId)}`, {
      token: args.token,
      signal: args.signal,
    });
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null;
    throw error;
  }
}

export function confirmPickup(args: {
  tripId: string;
  token: string;
  correlationId: string;
  idempotencyKey: string;
}): Promise<Trip> {
  const { tripId, token, correlationId, idempotencyKey } = args;
  return apiFetch<Trip>(
    `/api/svc-04/v1/trips/${encodeURIComponent(tripId)}/pickup-confirmation`,
    { method: 'POST', token, correlationId, idempotencyKey },
  );
}

export function sendTripLocation(args: {
  tripId: string;
  token: string;
  correlationId: string;
  position: GeoPoint;
  recordedAt: string;
}): Promise<void> {
  const { tripId, token, correlationId, position, recordedAt } = args;
  return apiFetch<void>(`/api/svc-04/v1/trips/${encodeURIComponent(tripId)}/locations`, {
    method: 'POST',
    body: { position, recordedAt },
    token,
    correlationId,
  });
}

export async function getLatestTripLocation(args: {
  tripId: string;
  token: string;
  signal?: AbortSignal;
}): Promise<TripLocationSample | null> {
  try {
    return await apiFetch<TripLocationSample>(
      `/api/svc-04/v1/trips/${encodeURIComponent(args.tripId)}/location`,
      { token: args.token, signal: args.signal },
    );
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null;
    throw error;
  }
}

export function completeTrip(args: {
  tripId: string;
  token: string;
  correlationId: string;
  idempotencyKey: string;
}): Promise<Trip> {
  const { tripId, token, correlationId, idempotencyKey } = args;
  return apiFetch<Trip>(`/api/svc-04/v1/trips/${encodeURIComponent(tripId)}/complete`, {
    method: 'POST',
    token,
    correlationId,
    idempotencyKey,
  });
}

export function cancelTrip(args: {
  tripId: string;
  token: string;
  correlationId: string;
  idempotencyKey: string;
}): Promise<Trip> {
  const { tripId, token, correlationId, idempotencyKey } = args;
  return apiFetch<Trip>(`/api/svc-04/v1/trips/${encodeURIComponent(tripId)}/cancel`, {
    method: 'POST',
    token,
    correlationId,
    idempotencyKey,
  });
}

export function isTerminalTripStatus(status: TripStatus): boolean {
  return status === 'completed' || status === 'cancelled';
}
