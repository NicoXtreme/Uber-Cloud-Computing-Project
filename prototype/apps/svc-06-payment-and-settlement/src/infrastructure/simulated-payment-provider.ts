import { createHash } from 'node:crypto';
import {
  normalizeChargeRequest,
  paymentProviderOutcomes,
  type ChargeRequest,
  type ChargeResult,
  type PaymentProvider,
  type PaymentProviderOutcome,
} from '../domain/payment-provider.js';

export interface SimulatedPaymentProviderOptions {
  readonly outcomesByTripId?: Readonly<Record<string, PaymentProviderOutcome>>;
  readonly defaultOutcome?: PaymentProviderOutcome;
}

const declineReasons: Readonly<Record<PaymentProviderOutcome, string | undefined>> = {
  approved: undefined,
  declined: 'insufficient_funds',
  timeout: 'provider_timeout',
};

export class SimulatedPaymentProvider implements PaymentProvider {
  private readonly outcomesByTripId: Readonly<Record<string, PaymentProviderOutcome>>;
  private readonly defaultOutcome: PaymentProviderOutcome;

  constructor(options: SimulatedPaymentProviderOptions = {}) {
    this.outcomesByTripId = { ...(options.outcomesByTripId ?? {}) };
    const fallback = options.defaultOutcome ?? 'approved';
    if (!(paymentProviderOutcomes as readonly string[]).includes(fallback)) {
      throw new Error(`defaultOutcome must be one of ${paymentProviderOutcomes.join(', ')}.`);
    }
    this.defaultOutcome = fallback;
  }

  async charge(request: ChargeRequest): Promise<ChargeResult> {
    const normalized = normalizeChargeRequest(request);
    const outcome = this.outcomesByTripId[normalized.tripId] ?? this.defaultOutcome;
    const providerReference = fingerprint(normalized.tripId, normalized.amount.amountMinor, normalized.amount.currency);
    const reason = declineReasons[outcome];
    return reason === undefined
      ? { outcome, providerReference }
      : { outcome, providerReference, declineReason: reason };
  }
}

function fingerprint(tripId: string, amountMinor: number, currency: string): string {
  const hash = createHash('sha256').update(`${tripId}|${amountMinor}|${currency}`).digest('hex');
  return `sim_${hash.slice(0, 24)}`;
}
