import { PaymentRepositoryError } from './errors.js';
import type { PaymentProviderOutcome } from './payment-provider.js';

export const paymentEventTypes = ['charge', 'refund'] as const;
export type PaymentEventType = typeof paymentEventTypes[number];

export interface NewPaymentEvent {
  readonly paymentOrderId: string;
  readonly eventType: PaymentEventType;
  readonly idempotencyKey: string;
  readonly outcome?: PaymentProviderOutcome;
  readonly providerReference?: string;
  readonly declineReason?: string;
}

export interface PaymentEvent extends NewPaymentEvent {
  readonly id: string;
  readonly createdAt: string;
}

const idempotencyKeyPattern = /^[A-Za-z0-9._~+/=:-]{1,128}$/;

export function normalizeNewPaymentEvent(input: NewPaymentEvent): NewPaymentEvent {
  const paymentOrderId = typeof input.paymentOrderId === 'string' ? input.paymentOrderId.trim() : '';
  const eventType = input.eventType;
  const idempotencyKey = typeof input.idempotencyKey === 'string' ? input.idempotencyKey.trim() : '';
  if (paymentOrderId.length === 0) {
    throw new PaymentRepositoryError('validation_failed', 'Payment event order id cannot be empty.');
  }
  if (!(paymentEventTypes as readonly string[]).includes(eventType)) {
    throw new PaymentRepositoryError(
      'validation_failed',
      `Payment event type must be one of ${paymentEventTypes.join(', ')}.`,
    );
  }
  if (!idempotencyKeyPattern.test(idempotencyKey)) {
    throw new PaymentRepositoryError(
      'validation_failed',
      'Idempotency key must contain 1 to 128 URL-safe characters.',
    );
  }
  return {
    paymentOrderId,
    eventType,
    idempotencyKey,
    outcome: input.outcome,
    providerReference: typeof input.providerReference === 'string' ? input.providerReference : undefined,
    declineReason: typeof input.declineReason === 'string' ? input.declineReason : undefined,
  };
}

export interface PaymentEventRepository {
  insert(input: NewPaymentEvent): Promise<PaymentEvent>;
  findByIdempotencyKey(
    paymentOrderId: string,
    eventType: PaymentEventType,
    idempotencyKey: string,
  ): Promise<PaymentEvent | null>;
  listByPaymentOrder(paymentOrderId: string): Promise<readonly PaymentEvent[]>;
}
