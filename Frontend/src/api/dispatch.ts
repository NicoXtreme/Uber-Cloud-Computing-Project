import { ApiError, apiFetch } from '@/api/client';
import type { GeoPoint } from '@/api/rides';

export type AvailabilityState =
  | { available: true; location: GeoPoint }
  | { available: false; location?: GeoPoint };

export function putAvailability(args: {
  driverId: string;
  token: string;
  correlationId: string;
  state: AvailabilityState;
}): Promise<AvailabilityState> {
  const { driverId, token, correlationId, state } = args;
  return apiFetch<AvailabilityState>(
    `/api/svc-03/v1/drivers/${encodeURIComponent(driverId)}/availability`,
    {
      method: 'PUT',
      body: state,
      token,
      correlationId,
    },
  );
}

export type Offer = {
  id: string;
  rideRequestId: string;
  driverId: string;
  status: 'pending' | 'accepted' | 'rejected' | 'expired';
  createdAt: string;
  updatedAt: string;
  expiresAt: string;
};

export async function getCurrentOffer(args: {
  driverId: string;
  signal?: AbortSignal;
}): Promise<Offer | null> {
  try {
    return await apiFetch<Offer>(
      `/api/svc-03/v1/drivers/${encodeURIComponent(args.driverId)}/offers/current`,
      { signal: args.signal },
    );
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null;
    throw error;
  }
}

export function acceptOffer(args: {
  offerId: string;
  driverId: string;
  token: string;
  correlationId: string;
  idempotencyKey: string;
}): Promise<Offer> {
  const { offerId, driverId, token, correlationId, idempotencyKey } = args;
  return apiFetch<Offer>(`/api/svc-03/v1/offers/${encodeURIComponent(offerId)}/accept`, {
    method: 'POST',
    body: { driverId },
    token,
    correlationId,
    idempotencyKey,
  });
}

export function rejectOffer(args: {
  offerId: string;
  driverId: string;
  token: string;
  correlationId: string;
  idempotencyKey: string;
}): Promise<Offer> {
  const { offerId, driverId, token, correlationId, idempotencyKey } = args;
  return apiFetch<Offer>(`/api/svc-03/v1/offers/${encodeURIComponent(offerId)}/reject`, {
    method: 'POST',
    body: { driverId },
    token,
    correlationId,
    idempotencyKey,
  });
}
