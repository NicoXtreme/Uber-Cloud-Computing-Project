import type { Pool } from 'pg';
import {
  normalizeNewPaymentOrder,
  type NewPaymentOrder,
  type PaymentOrder,
  type PaymentOrderRepository,
  type PaymentOrderStatus,
} from '../domain/payment-order.js';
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

function mapRow(row: PaymentOrderRow): PaymentOrder {
  const amountMinor = typeof row.amount_minor === 'string' ? Number(row.amount_minor) : row.amount_minor;
  if (!Number.isSafeInteger(amountMinor)) {
    throw new Error('Payment amount is outside the safe integer range for JavaScript.');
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

export class PostgresPaymentOrderRepository implements PaymentOrderRepository {
  constructor(private readonly pool: Pool) {}

  async insert(input: NewPaymentOrder): Promise<PaymentOrder> {
    const normalized = normalizeNewPaymentOrder(input);
    try {
      const { rows } = await this.pool.query<PaymentOrderRow>(
        `INSERT INTO payment_orders (trip_id, amount_minor, currency, status)
         VALUES ($1, $2, $3, $4)
         RETURNING id, trip_id, amount_minor, currency, status, created_at, updated_at`,
        [normalized.tripId, normalized.amount.amountMinor, normalized.amount.currency, normalized.status],
      );
      return mapRow(rows[0]);
    } catch (cause) {
      throw translatePostgresError(cause, 'Could not insert the payment order.');
    }
  }

  async findById(id: string): Promise<PaymentOrder | null> {
    try {
      const { rows } = await this.pool.query<PaymentOrderRow>(
        `SELECT id, trip_id, amount_minor, currency, status, created_at, updated_at
           FROM payment_orders WHERE id = $1`,
        [id],
      );
      return rows[0] ? mapRow(rows[0]) : null;
    } catch (cause) {
      throw translatePostgresError(cause, 'Could not read the payment order.');
    }
  }

  async findByTripId(tripId: string): Promise<PaymentOrder | null> {
    try {
      const { rows } = await this.pool.query<PaymentOrderRow>(
        `SELECT id, trip_id, amount_minor, currency, status, created_at, updated_at
           FROM payment_orders WHERE trip_id = $1`,
        [tripId],
      );
      return rows[0] ? mapRow(rows[0]) : null;
    } catch (cause) {
      throw translatePostgresError(cause, 'Could not read the payment order.');
    }
  }
}
