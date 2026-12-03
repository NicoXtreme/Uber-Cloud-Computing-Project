import { apiFetch } from '@/api/client';

export type GeoPoint = { latitude: number; longitude: number };

export type ServiceType = 'standard' | 'premium' | 'xl';

export type RideStatus =
  | 'pending_confirmation'
  | 'searching'
  | 'matched'
  | 'accepted'
  | 'no_driver_found'
  | 'expired'
  | 'cancelled'
  | 'completed';

export type FareAmount = { amountMinor: number; currency: string };

export type Quote = {
  id: string;
  fare: FareAmount;
  etaSeconds: number;
  expiresAt: string;
};

export type RideRequest = {
  id: string;
  status: RideStatus;
  pickup: GeoPoint;
  destination: GeoPoint;
  serviceType: ServiceType;
  quote?: Quote;
  driverId?: string | null;
  tripId?: string;
};

export type CreateRideArgs = {
  pickup: GeoPoint;
  destination: GeoPoint;
  serviceType: ServiceType;
  token: string;
  correlationId: string;
};

export function createRideRequest(args: CreateRideArgs): Promise<RideRequest> {
  const { pickup, destination, serviceType, token, correlationId } = args;
  return apiFetch<RideRequest>('/api/svc-02/v1/ride-requests', {
    method: 'POST',
    body: { pickup, destination, serviceType },
    token,
    correlationId,
  });
}

export type ConfirmRideArgs = {
  rideId: string;
  quoteId: string;
  token: string;
  correlationId: string;
  idempotencyKey: string;
};

export function confirmRideRequest(args: ConfirmRideArgs): Promise<RideRequest> {
  const { rideId, quoteId, token, correlationId, idempotencyKey } = args;
  return apiFetch<RideRequest>(`/api/svc-02/v1/ride-requests/${encodeURIComponent(rideId)}/confirm`, {
    method: 'POST',
    body: { quoteId },
    token,
    correlationId,
    idempotencyKey,
  });
}

export type GetRideArgs = {
  rideId: string;
  token: string;
  signal?: AbortSignal;
};

export function getRideRequest(args: GetRideArgs): Promise<RideRequest> {
  const { rideId, token, signal } = args;
  return apiFetch<RideRequest>(`/api/svc-02/v1/ride-requests/${encodeURIComponent(rideId)}`, {
    token,
    signal,
  });
}

export type CancelRideArgs = {
  rideId: string;
  token: string;
  correlationId: string;
  reason?: string;
};

export function cancelRideRequest(args: CancelRideArgs): Promise<RideRequest> {
  const { rideId, token, correlationId, reason } = args;
  return apiFetch<RideRequest>(`/api/svc-02/v1/ride-requests/${encodeURIComponent(rideId)}/cancel`, {
    method: 'POST',
    body: reason ? { reason } : {},
    token,
    correlationId,
  });
}

export function isCancellableStatus(status: RideStatus): boolean {
  return status === 'pending_confirmation' || status === 'searching';
}

export const TERMINAL_STATUSES: RideStatus[] = [
  'matched',
  'accepted',
  'no_driver_found',
  'expired',
  'cancelled',
  'completed',
];

export function isTerminalStatus(status: RideStatus): boolean {
  return TERMINAL_STATUSES.includes(status);
}
