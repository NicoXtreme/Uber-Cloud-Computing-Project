import type { Pool, PoolClient } from 'pg';
import { PaymentRepositoryError } from '../domain/errors.js';
import { normalizeNewPaymentOrder, type PaymentOrder, type PaymentOrderStatus } from '../domain/payment-order.js';
import type { PaymentEvent } from '../domain/payment-event.js';
import { normalizeNewPaymentEvent } from '../domain/payment-event.js';
import type { PaymentProvider } from '../domain/payment-provider.js';
import type {
  ChargeTripInput,
  ChargeTripResult,
  PaymentChargeStore,
} from '../application/charge-trip.js';
import { statusAfter } from '../application/charge-trip.js';
import { findByIdempotencyKey, insertEvent } from './postgres-payment-event-repository.js';
import { translatePostgresError } from './postgres-errors.js';

interface PaymentOrderRow {
  id: string;
  trip_id: string;
  amount_minor: string | number;
  currency: string;
  status: string;
  created_at: Date;
  updated_at: Date;
}

function mapOrder(row: PaymentOrderRow): PaymentOrder {
  const amountMinor = typeof row.amount_minor === 'string' ? Number(row.amount_minor) : row.amount_minor;
  if (!Number.isSafeInteger(amountMinor)) {
    throw new PaymentRepositoryError('storage_failure', 'Payment amount is outside the safe integer range.');
  }
  return {
    id: row.id,
    tripId: row.trip_id,
    amount: { amountMinor, currency: row.currency },
    status: row.status as PaymentOrderStatus,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

async function upsertOrderLocked(
  client: PoolClient,
  tripId: string,
  amountMinor: number,
  currency: string,
): Promise<PaymentOrder> {
  const inserted = await client.query<PaymentOrderRow>(
    `INSERT INTO payment_orders (trip_id, amount_minor, currency, status)
       VALUES ($1, $2, $3, 'pending')
       ON CONFLICT (trip_id) DO NOTHING
       RETURNING id, trip_id, amount_minor, currency, status, created_at, updated_at`,
    [tripId, amountMinor, currency],
  );
  if (inserted.rows[0]) {
    const locked = await client.query<PaymentOrderRow>(
      `SELECT id, trip_id, amount_minor, currency, status, created_at, updated_at
         FROM payment_orders WHERE id = $1 FOR UPDATE`,
      [inserted.rows[0].id],
    );
    return mapOrder(locked.rows[0]);
  }
  const existing = await client.query<PaymentOrderRow>(
    `SELECT id, trip_id, amount_minor, currency, status, created_at, updated_at
       FROM payment_orders WHERE trip_id = $1 FOR UPDATE`,
    [tripId],
  );
  if (!existing.rows[0]) {
    throw new PaymentRepositoryError('storage_failure', 'Payment order vanished after upsert.');
  }
  return mapOrder(existing.rows[0]);
}

async function updateOrderStatus(
  client: PoolClient,
  orderId: string,
  status: PaymentOrderStatus,
): Promise<PaymentOrder> {
  const { rows } = await client.query<PaymentOrderRow>(
    `UPDATE payment_orders
        SET status = $2, updated_at = now()
      WHERE id = $1
      RETURNING id, trip_id, amount_minor, currency, status, created_at, updated_at`,
    [orderId, status],
  );
  return mapOrder(rows[0]);
}

export class PostgresChargeStore implements PaymentChargeStore {
  constructor(private readonly pool: Pool) {}

  async chargeTransaction(input: ChargeTripInput, provider: PaymentProvider): Promise<ChargeTripResult> {
    const normalizedOrder = normalizeNewPaymentOrder({ tripId: input.tripId, amount: input.amount });
    const idempotencyKey = normalizeNewPaymentEvent({
      paymentOrderId: 'placeholder-order-id',
      eventType: 'charge',
      idempotencyKey: input.idempotencyKey,
    }).idempotencyKey;

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const order = await upsertOrderLocked(
        client,
        normalizedOrder.tripId,
        normalizedOrder.amount.amountMinor,
        normalizedOrder.amount.currency,
      );
      const existing = await findByIdempotencyKey(client, order.id, 'charge', idempotencyKey);
      let event: PaymentEvent;
      let finalOrder = order;
      let idempotentReplay = false;
      let outcome;
      if (existing) {
        event = existing;
        idempotentReplay = true;
        outcome = existing.outcome;
        if (!outcome) {
          throw new PaymentRepositoryError('storage_failure', 'Replayed charge event missing outcome.');
        }
      } else {
        const charge = await provider.charge({
          tripId: normalizedOrder.tripId,
          amount: normalizedOrder.amount,
        });
        event = await insertEvent(client, {
          paymentOrderId: order.id,
          eventType: 'charge',
          idempotencyKey,
          outcome: charge.outcome,
          providerReference: charge.providerReference,
          declineReason: charge.declineReason,
        });
        outcome = charge.outcome;
        const nextStatus = statusAfter(order.status, charge.outcome);
        if (nextStatus !== order.status) {
          finalOrder = await updateOrderStatus(client, order.id, nextStatus);
        }
      }
      await client.query('COMMIT');
      return { order: finalOrder, event, outcome, idempotentReplay };
    } catch (cause) {
      await client.query('ROLLBACK').catch(() => undefined);
      if (cause instanceof PaymentRepositoryError) throw cause;
      throw translatePostgresError(cause, 'Could not execute the charge transaction.');
    } finally {
      client.release();
    }
  }
}
