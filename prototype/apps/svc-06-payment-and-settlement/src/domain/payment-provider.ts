import { PaymentRepositoryError } from './errors.js';
import type { Money, PaymentOrderStatus } from './payment-order.js';

export const paymentProviderOutcomes = ['approved', 'declined', 'timeout'] as const;
export type PaymentProviderOutcome = typeof paymentProviderOutcomes[number];

export interface ChargeRequest {
  readonly tripId: string;
  readonly amount: Money;
}

export interface ChargeResult {
  readonly outcome: PaymentProviderOutcome;
  readonly providerReference: string;
  readonly declineReason?: string;
}

export interface PaymentProvider {
  charge(request: ChargeRequest): Promise<ChargeResult>;
}

export function mapProviderOutcomeToStatus(outcome: PaymentProviderOutcome): PaymentOrderStatus {
  switch (outcome) {
    case 'approved':
      return 'captured';
    case 'declined':
      return 'failed';
    case 'timeout':
      return 'pending';
  }
}

export function normalizeChargeRequest(input: ChargeRequest): ChargeRequest {
  const tripId = typeof input.tripId === 'string' ? input.tripId.trim() : '';
  const amountMinor = input.amount?.amountMinor;
  const rawCurrency = typeof input.amount?.currency === 'string' ? input.amount.currency.trim().toUpperCase() : '';
  if (tripId.length === 0) {
    throw new PaymentRepositoryError('validation_failed', 'Charge trip id cannot be empty.');
  }
  if (!Number.isInteger(amountMinor) || (amountMinor as number) < 0) {
    throw new PaymentRepositoryError('validation_failed', 'Charge amountMinor must be a non-negative integer.');
  }
  if (!/^[A-Z]{3}$/.test(rawCurrency)) {
    throw new PaymentRepositoryError('validation_failed', 'Charge currency must be an ISO 4217 three-letter code.');
  }
  return { tripId, amount: { amountMinor: amountMinor as number, currency: rawCurrency } };
}
