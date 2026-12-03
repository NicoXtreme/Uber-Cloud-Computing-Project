import { ApiError, apiFetch } from '@/api/client';
import type { GeoPoint } from '@/api/rides';

export type TripStatus =
  | 'created'
  | 'driver_en_route'
  | 'picked_up'
  | 'in_progress'
  | 'completed'
  | 'cancelled';

export type Trip = {
  id: string;
  rideRequestId: string;
  riderId: string;
  driverId: string;
  status: TripStatus;
  pickup: GeoPoint;
  destination: GeoPoint;
  driverLocation?: GeoPoint | null;
  fare?: { amountMinor: number; currency: string };
  startedAt?: string | null;
  completedAt?: string | null;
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

export function markPickup(args: {
  tripId: string;
  token: string;
  correlationId: string;
  idempotencyKey: string;
}): Promise<Trip> {
  const { tripId, token, correlationId, idempotencyKey } = args;
  return apiFetch<Trip>(`/api/svc-04/v1/trips/${encodeURIComponent(tripId)}/pickup`, {
    method: 'POST',
    token,
    correlationId,
    idempotencyKey,
  });
}

export function updateDriverLocation(args: {
  tripId: string;
  token: string;
  correlationId: string;
  location: GeoPoint;
}): Promise<Trip> {
  const { tripId, token, correlationId, location } = args;
  return apiFetch<Trip>(`/api/svc-04/v1/trips/${encodeURIComponent(tripId)}/location`, {
    method: 'POST',
    body: { location },
    token,
    correlationId,
  });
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
