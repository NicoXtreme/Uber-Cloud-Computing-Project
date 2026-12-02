import { PaymentRepositoryError } from './errors.js';

export const paymentOrderStatuses = ['pending', 'authorized', 'captured', 'failed', 'refunded'] as const;
export type PaymentOrderStatus = typeof paymentOrderStatuses[number];

export interface Money {
  readonly amountMinor: number;
  readonly currency: string;
}

export interface NewPaymentOrder {
  readonly tripId: string;
  readonly amount: Money;
  readonly status?: PaymentOrderStatus;
}

export interface PaymentOrder {
  readonly id: string;
  readonly tripId: string;
  readonly amount: Money;
  readonly status: PaymentOrderStatus;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export function normalizeNewPaymentOrder(input: NewPaymentOrder): Required<NewPaymentOrder> {
  const tripId = typeof input.tripId === 'string' ? input.tripId.trim() : '';
  const amountMinor = input.amount?.amountMinor;
  const rawCurrency = typeof input.amount?.currency === 'string' ? input.amount.currency.trim().toUpperCase() : '';
  const status = input.status ?? 'pending';
  if (tripId.length === 0) {
    throw new PaymentRepositoryError('validation_failed', 'Payment trip id cannot be empty.');
  }
  if (!Number.isInteger(amountMinor) || (amountMinor as number) < 0) {
    throw new PaymentRepositoryError('validation_failed', 'Payment amountMinor must be a non-negative integer.');
  }
  if (!/^[A-Z]{3}$/.test(rawCurrency)) {
    throw new PaymentRepositoryError('validation_failed', 'Payment currency must be an ISO 4217 three-letter code.');
  }
  if (!paymentOrderStatuses.includes(status)) {
    throw new PaymentRepositoryError(
      'validation_failed',
      `Payment status must be one of ${paymentOrderStatuses.join(', ')}.`,
    );
  }
  return {
    tripId,
    amount: { amountMinor: amountMinor as number, currency: rawCurrency },
    status,
  };
}

export interface PaymentOrderRepository {
  insert(input: NewPaymentOrder): Promise<PaymentOrder>;
  findById(id: string): Promise<PaymentOrder | null>;
  findByTripId(tripId: string): Promise<PaymentOrder | null>;
}

export function assertValidStatusTransition(
  from: PaymentOrderStatus,
  to: PaymentOrderStatus,
): void {
  const allowed: Readonly<Record<PaymentOrderStatus, readonly PaymentOrderStatus[]>> = {
    pending: ['pending', 'authorized', 'captured', 'failed'],
    authorized: ['captured', 'failed', 'refunded'],
    captured: ['refunded'],
    failed: [],
    refunded: [],
  };
  if (!allowed[from].includes(to)) {
    throw new PaymentRepositoryError(
      'validation_failed',
      `Payment status cannot move from ${from} to ${to}.`,
    );
  }
}
