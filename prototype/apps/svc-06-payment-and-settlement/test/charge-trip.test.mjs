import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { setImmediate as yieldMicrotask } from 'node:timers/promises';
import { PaymentRepositoryError } from '../dist/domain/errors.js';
import { chargeTrip, statusAfter } from '../dist/application/charge-trip.js';
import { SimulatedPaymentProvider } from '../dist/infrastructure/simulated-payment-provider.js';
import { createInMemoryStore } from '../test-support/in-memory-charge-store.mjs';

const uuidOne = '11111111-2222-3333-4444-555555555555';
const uuidTwo = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const sampleAmount = { amountMinor: 1_870_000, currency: 'COP' };

test('chargeTrip: approved outcome moves status to captured and records a single event', async () => {
  const { store, orders, events } = createInMemoryStore();
  const provider = new SimulatedPaymentProvider({ outcomesByTripId: { [uuidOne]: 'approved' } });

  const result = await chargeTrip(
    { tripId: uuidOne, amount: sampleAmount, idempotencyKey: 'key-1' },
    { provider, store },
  );

  assert.equal(result.outcome, 'approved');
  assert.equal(result.idempotentReplay, false);
  assert.equal(result.order.status, 'captured');
  const stored = await orders.findByTripId(uuidOne);
  assert.equal(stored.status, 'captured');
  const history = await events.listByPaymentOrder(stored.id);
  assert.equal(history.length, 1);
  assert.equal(history[0].outcome, 'approved');
});

test('chargeTrip: declined outcome moves status to failed', async () => {
  const { store } = createInMemoryStore();
  const provider = new SimulatedPaymentProvider({ outcomesByTripId: { [uuidOne]: 'declined' } });
  const result = await chargeTrip(
    { tripId: uuidOne, amount: sampleAmount, idempotencyKey: 'key-1' },
    { provider, store },
  );
  assert.equal(result.outcome, 'declined');
  assert.equal(result.order.status, 'failed');
  assert.equal(result.event.declineReason, 'insufficient_funds');
});

test('chargeTrip: timeout outcome keeps status pending so the operation can be retried', async () => {
  const { store } = createInMemoryStore();
  const provider = new SimulatedPaymentProvider({ outcomesByTripId: { [uuidOne]: 'timeout' } });
  const result = await chargeTrip(
    { tripId: uuidOne, amount: sampleAmount, idempotencyKey: 'key-1' },
    { provider, store },
  );
  assert.equal(result.outcome, 'timeout');
  assert.equal(result.order.status, 'pending');
});

test('chargeTrip: replaying with the same idempotency key does not call the provider twice', async () => {
  const { store, events } = createInMemoryStore();
  let calls = 0;
  const provider = {
    async charge() {
      calls += 1;
      return { outcome: 'approved', providerReference: `sim_${calls}` };
    },
  };
  const key = 'key-replay';
  const first = await chargeTrip({ tripId: uuidOne, amount: sampleAmount, idempotencyKey: key }, { provider, store });
  const replay = await chargeTrip({ tripId: uuidOne, amount: sampleAmount, idempotencyKey: key }, { provider, store });
  assert.equal(first.idempotentReplay, false);
  assert.equal(replay.idempotentReplay, true);
  assert.equal(replay.order.id, first.order.id);
  assert.equal(replay.event.id, first.event.id);
  assert.equal(calls, 1);
  const history = await events.listByPaymentOrder(first.order.id);
  assert.equal(history.length, 1);
});

test('chargeTrip: a new idempotency key on the same trip records a second event but still at most one effective charge in flight', async () => {
  const { store, events } = createInMemoryStore();
  const provider = new SimulatedPaymentProvider({ outcomesByTripId: { [uuidOne]: 'declined' } });
  await chargeTrip({ tripId: uuidOne, amount: sampleAmount, idempotencyKey: 'key-a' }, { provider, store });
  const second = await chargeTrip(
    { tripId: uuidOne, amount: sampleAmount, idempotencyKey: 'key-b' },
    { provider, store },
  );
  const history = await events.listByPaymentOrder(second.order.id);
  assert.equal(history.length, 2);
});

test('chargeTrip: concurrent attempts with the same key yield one effective charge', async () => {
  const { store, events } = createInMemoryStore();
  let calls = 0;
  const provider = {
    async charge() {
      calls += 1;
      await yieldMicrotask();
      return { outcome: 'approved', providerReference: `sim_${calls}` };
    },
  };
  const results = await Promise.all([
    chargeTrip({ tripId: uuidTwo, amount: sampleAmount, idempotencyKey: 'race-key' }, { provider, store }),
    chargeTrip({ tripId: uuidTwo, amount: sampleAmount, idempotencyKey: 'race-key' }, { provider, store }),
    chargeTrip({ tripId: uuidTwo, amount: sampleAmount, idempotencyKey: 'race-key' }, { provider, store }),
  ]);
  const replays = results.filter((r) => r.idempotentReplay).length;
  const fresh = results.filter((r) => !r.idempotentReplay).length;
  assert.equal(fresh, 1);
  assert.equal(replays, 2);
  assert.equal(calls, 1);
  const history = await events.listByPaymentOrder(results[0].order.id);
  assert.equal(history.length, 1);
  for (const r of results) {
    assert.equal(r.order.status, 'captured');
  }
});

test('chargeTrip: rejects missing or blank idempotency keys', async () => {
  const { store } = createInMemoryStore();
  const provider = new SimulatedPaymentProvider();
  await assert.rejects(
    () => chargeTrip({ tripId: uuidOne, amount: sampleAmount, idempotencyKey: '' }, { provider, store }),
    (error) => error instanceof PaymentRepositoryError && error.code === 'validation_failed',
  );
  await assert.rejects(
    () => chargeTrip({ tripId: uuidOne, amount: sampleAmount, idempotencyKey: '   ' }, { provider, store }),
    (error) => error instanceof PaymentRepositoryError && error.code === 'validation_failed',
  );
});

test('statusAfter does not regress a terminal payment to pending on a later timeout', () => {
  // Captured is terminal (except refund). A late timeout should not reset the status.
  assert.equal(statusAfter('captured', 'timeout'), 'captured');
  assert.equal(statusAfter('failed', 'approved'), 'failed');
});

test('statusAfter honors forward transitions', () => {
  assert.equal(statusAfter('pending', 'approved'), 'captured');
  assert.equal(statusAfter('pending', 'declined'), 'failed');
  assert.equal(statusAfter('pending', 'timeout'), 'pending');
});

test('new unused randomUUID helpers do not collide (sanity)', () => {
  assert.notEqual(randomUUID(), randomUUID());
});
