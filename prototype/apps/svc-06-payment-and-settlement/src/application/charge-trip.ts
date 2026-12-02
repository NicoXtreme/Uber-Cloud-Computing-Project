import { PaymentRepositoryError } from '../domain/errors.js';
import {
  assertValidStatusTransition,
  type Money,
  type PaymentOrder,
  type PaymentOrderStatus,
} from '../domain/payment-order.js';
import type { PaymentEvent } from '../domain/payment-event.js';
import {
  mapProviderOutcomeToStatus,
  type PaymentProvider,
  type PaymentProviderOutcome,
} from '../domain/payment-provider.js';

export interface ChargeTripInput {
  readonly tripId: string;
  readonly amount: Money;
  readonly idempotencyKey: string;
}

export interface ChargeTripResult {
  readonly order: PaymentOrder;
  readonly event: PaymentEvent;
  readonly outcome: PaymentProviderOutcome;
  readonly idempotentReplay: boolean;
}

/**
 * Executes the full charge pipeline transactionally so that two concurrent
 * attempts for the same (tripId, idempotencyKey) produce exactly one effective
 * charge and a single new history row.
 */
export interface PaymentChargeStore {
  chargeTransaction(input: ChargeTripInput, provider: PaymentProvider): Promise<ChargeTripResult>;
}

export interface ChargeTripDependencies {
  readonly provider: PaymentProvider;
  readonly store: PaymentChargeStore;
}

export async function chargeTrip(
  input: ChargeTripInput,
  deps: ChargeTripDependencies,
): Promise<ChargeTripResult> {
  if (typeof input.idempotencyKey !== 'string' || input.idempotencyKey.trim().length === 0) {
    throw new PaymentRepositoryError('validation_failed', 'An idempotency key is required.');
  }
  return deps.store.chargeTransaction(input, deps.provider);
}

export function statusAfter(
  previous: PaymentOrderStatus,
  outcome: PaymentProviderOutcome,
): PaymentOrderStatus {
  const next = mapProviderOutcomeToStatus(outcome);
  if (previous === next) return previous;
  try {
    assertValidStatusTransition(previous, next);
    return next;
  } catch {
    return previous;
  }
}
