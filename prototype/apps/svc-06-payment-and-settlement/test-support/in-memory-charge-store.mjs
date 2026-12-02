import { randomUUID } from 'node:crypto';
import { PaymentRepositoryError } from '../dist/domain/errors.js';
import { normalizeNewPaymentOrder } from '../dist/domain/payment-order.js';
import { normalizeNewPaymentEvent } from '../dist/domain/payment-event.js';
import { statusAfter } from '../dist/application/charge-trip.js';

export function createInMemoryStore() {
  const ordersByTripId = new Map();
  const ordersById = new Map();
  const events = [];
  const eventLocks = new Map();

  function cloneOrder(order) {
    return { ...order, amount: { ...order.amount } };
  }

  async function acquire(orderId) {
    while (eventLocks.get(orderId)) {
      await eventLocks.get(orderId);
    }
    let release;
    const gate = new Promise((resolve) => (release = resolve));
    eventLocks.set(orderId, gate);
    return () => {
      eventLocks.delete(orderId);
      release();
    };
  }

  const store = {
    async chargeTransaction(input, provider) {
      const normalized = normalizeNewPaymentOrder({ tripId: input.tripId, amount: input.amount });
      const key = normalizeNewPaymentEvent({
        paymentOrderId: 'placeholder',
        eventType: 'charge',
        idempotencyKey: input.idempotencyKey,
      }).idempotencyKey;

      let order = ordersByTripId.get(normalized.tripId);
      if (!order) {
        const now = new Date().toISOString();
        order = {
          id: randomUUID(),
          tripId: normalized.tripId,
          amount: normalized.amount,
          status: 'pending',
          createdAt: now,
          updatedAt: now,
        };
        ordersByTripId.set(normalized.tripId, order);
        ordersById.set(order.id, order);
      }

      const release = await acquire(order.id);
      try {
        const existing = events.find(
          (event) => event.paymentOrderId === order.id && event.eventType === 'charge' && event.idempotencyKey === key,
        );
        if (existing) {
          return {
            order: cloneOrder(ordersById.get(order.id)),
            event: { ...existing },
            outcome: existing.outcome,
            idempotentReplay: true,
          };
        }
        const charge = await provider.charge({ tripId: normalized.tripId, amount: normalized.amount });
        const event = {
          id: randomUUID(),
          paymentOrderId: order.id,
          eventType: 'charge',
          idempotencyKey: key,
          outcome: charge.outcome,
          providerReference: charge.providerReference,
          declineReason: charge.declineReason,
          createdAt: new Date().toISOString(),
        };
        events.push(event);
        const next = statusAfter(order.status, charge.outcome);
        if (next !== order.status) {
          order = { ...order, status: next, updatedAt: new Date().toISOString() };
          ordersByTripId.set(normalized.tripId, order);
          ordersById.set(order.id, order);
        }
        return {
          order: cloneOrder(order),
          event: { ...event },
          outcome: charge.outcome,
          idempotentReplay: false,
        };
      } finally {
        release();
      }
    },
  };

  const orders = {
    async findById(id) {
      const found = ordersById.get(id);
      return found ? cloneOrder(found) : null;
    },
    async findByTripId(tripId) {
      const found = ordersByTripId.get(tripId);
      return found ? cloneOrder(found) : null;
    },
    async insert(input) {
      const normalized = normalizeNewPaymentOrder(input);
      if (ordersByTripId.has(normalized.tripId)) {
        throw new PaymentRepositoryError('already_exists', 'Payment order already exists for trip.');
      }
      const now = new Date().toISOString();
      const order = {
        id: randomUUID(),
        tripId: normalized.tripId,
        amount: normalized.amount,
        status: normalized.status,
        createdAt: now,
        updatedAt: now,
      };
      ordersByTripId.set(normalized.tripId, order);
      ordersById.set(order.id, order);
      return cloneOrder(order);
    },
  };

  const eventRepo = {
    async insert(input) {
      const normalized = normalizeNewPaymentEvent(input);
      const duplicate = events.some(
        (e) =>
          e.paymentOrderId === normalized.paymentOrderId &&
          e.eventType === normalized.eventType &&
          e.idempotencyKey === normalized.idempotencyKey,
      );
      if (duplicate) {
        throw new PaymentRepositoryError('already_exists', 'Payment event already exists.');
      }
      const event = {
        id: randomUUID(),
        ...normalized,
        createdAt: new Date().toISOString(),
      };
      events.push(event);
      return { ...event };
    },
    async findByIdempotencyKey(paymentOrderId, eventType, idempotencyKey) {
      const found = events.find(
        (e) => e.paymentOrderId === paymentOrderId && e.eventType === eventType && e.idempotencyKey === idempotencyKey,
      );
      return found ? { ...found } : null;
    },
    async listByPaymentOrder(paymentOrderId) {
      return events.filter((e) => e.paymentOrderId === paymentOrderId).map((e) => ({ ...e }));
    },
  };

  return { store, orders, events: eventRepo };
}
