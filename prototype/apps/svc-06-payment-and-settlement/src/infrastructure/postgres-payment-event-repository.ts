import type { Pool, PoolClient } from 'pg';
import {
  normalizeNewPaymentEvent,
  type NewPaymentEvent,
  type PaymentEvent,
  type PaymentEventRepository,
  type PaymentEventType,
} from '../domain/payment-event.js';
import type { PaymentProviderOutcome } from '../domain/payment-provider.js';
import { translatePostgresError } from './postgres-errors.js';

interface PaymentEventRow {
  id: string;
  payment_order_id: string;
  event_type: string;
  outcome: string | null;
  provider_reference: string | null;
  decline_reason: string | null;
  idempotency_key: string;
  created_at: Date;
}

function mapRow(row: PaymentEventRow): PaymentEvent {
  return {
    id: row.id,
    paymentOrderId: row.payment_order_id,
    eventType: row.event_type as PaymentEventType,
    outcome: (row.outcome ?? undefined) as PaymentProviderOutcome | undefined,
    providerReference: row.provider_reference ?? undefined,
    declineReason: row.decline_reason ?? undefined,
    idempotencyKey: row.idempotency_key,
    createdAt: row.created_at.toISOString(),
  };
}

type Executor = Pool | PoolClient;

export class PostgresPaymentEventRepository implements PaymentEventRepository {
  constructor(private readonly pool: Pool) {}

  async insert(input: NewPaymentEvent): Promise<PaymentEvent> {
    return insertEvent(this.pool, input);
  }

  async findByIdempotencyKey(
    paymentOrderId: string,
    eventType: PaymentEventType,
    idempotencyKey: string,
  ): Promise<PaymentEvent | null> {
    return findByIdempotencyKey(this.pool, paymentOrderId, eventType, idempotencyKey);
  }

  async listByPaymentOrder(paymentOrderId: string): Promise<readonly PaymentEvent[]> {
    try {
      const { rows } = await this.pool.query<PaymentEventRow>(
        `SELECT id, payment_order_id, event_type, outcome, provider_reference, decline_reason,
                idempotency_key, created_at
           FROM payment_events
          WHERE payment_order_id = $1
          ORDER BY created_at ASC, id ASC`,
        [paymentOrderId],
      );
      return rows.map(mapRow);
    } catch (cause) {
      throw translatePostgresError(cause, 'Could not list payment events.');
    }
  }
}

export async function insertEvent(executor: Executor, input: NewPaymentEvent): Promise<PaymentEvent> {
  const normalized = normalizeNewPaymentEvent(input);
  try {
    const { rows } = await executor.query<PaymentEventRow>(
      `INSERT INTO payment_events
         (payment_order_id, event_type, outcome, provider_reference, decline_reason, idempotency_key)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id, payment_order_id, event_type, outcome, provider_reference, decline_reason,
                 idempotency_key, created_at`,
      [
        normalized.paymentOrderId,
        normalized.eventType,
        normalized.outcome ?? null,
        normalized.providerReference ?? null,
        normalized.declineReason ?? null,
        normalized.idempotencyKey,
      ],
    );
    return mapRow(rows[0]);
  } catch (cause) {
    throw translatePostgresError(cause, 'Could not insert the payment event.');
  }
}

export async function findByIdempotencyKey(
  executor: Executor,
  paymentOrderId: string,
  eventType: PaymentEventType,
  idempotencyKey: string,
): Promise<PaymentEvent | null> {
  try {
    const { rows } = await executor.query<PaymentEventRow>(
      `SELECT id, payment_order_id, event_type, outcome, provider_reference, decline_reason,
              idempotency_key, created_at
         FROM payment_events
        WHERE payment_order_id = $1 AND event_type = $2 AND idempotency_key = $3`,
      [paymentOrderId, eventType, idempotencyKey],
    );
    return rows[0] ? mapRow(rows[0]) : null;
  } catch (cause) {
    throw translatePostgresError(cause, 'Could not read the payment event.');
  }
}
