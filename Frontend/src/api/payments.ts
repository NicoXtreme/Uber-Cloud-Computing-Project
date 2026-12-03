import { ApiError, apiFetch } from '@/api/client';

export type PaymentStatus = 'pending' | 'captured' | 'failed' | 'refunded';

export type TripPayment = {
  id: string;
  tripId: string;
  amount: { amountMinor: number; currency: string };
  status: PaymentStatus;
  createdAt: string;
  updatedAt: string;
};

export async function getPaymentForTrip(args: {
  tripId: string;
  token: string;
  signal?: AbortSignal;
}): Promise<TripPayment | null> {
  try {
    return await apiFetch<TripPayment>(
      `/api/svc-06/v1/payments/${encodeURIComponent(args.tripId)}`,
      { token: args.token, signal: args.signal },
    );
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null;
    throw error;
  }
}
