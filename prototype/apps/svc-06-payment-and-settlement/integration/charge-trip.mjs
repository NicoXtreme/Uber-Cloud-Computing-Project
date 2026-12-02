import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import process from 'node:process';
import test, { before, after } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath, URL } from 'node:url';
import { promisify } from 'node:util';
import { chargeTrip } from '../dist/application/charge-trip.js';
import { createPaymentPool } from '../dist/infrastructure/postgres.js';
import { PostgresChargeStore } from '../dist/infrastructure/postgres-charge-store.js';
import { PostgresPaymentEventRepository } from '../dist/infrastructure/postgres-payment-event-repository.js';
import { PostgresPaymentOrderRepository } from '../dist/infrastructure/postgres-payment-order-repository.js';
import { SimulatedPaymentProvider } from '../dist/infrastructure/simulated-payment-provider.js';

const run = promisify(execFile);
const migrateScript = fileURLToPath(new URL('../scripts/migrate.mjs', import.meta.url));

const pool = createPaymentPool();
const store = new PostgresChargeStore(pool);
const orders = new PostgresPaymentOrderRepository(pool);
const events = new PostgresPaymentEventRepository(pool);

const sampleAmount = { amountMinor: 1_870_000, currency: 'COP' };

before(async () => {
  await run(process.execPath, [migrateScript], { timeout: 15_000, env: process.env });
});

after(async () => {
  await pool.end();
});

async function reset() {
  await pool.query('TRUNCATE TABLE payment_events, payment_orders RESTART IDENTITY CASCADE');
}

test('chargeTrip: approved charge captures the order and persists one event', async () => {
  await reset();
  const tripId = randomUUID();
  const provider = new SimulatedPaymentProvider({ outcomesByTripId: { [tripId]: 'approved' } });
  const result = await chargeTrip(
    { tripId, amount: sampleAmount, idempotencyKey: 'key-1' },
    { provider, store },
  );
  assert.equal(result.outcome, 'approved');
  assert.equal(result.idempotentReplay, false);
  const stored = await orders.findByTripId(tripId);
  assert.equal(stored.status, 'captured');
  const history = await events.listByPaymentOrder(stored.id);
  assert.equal(history.length, 1);
  assert.equal(history[0].outcome, 'approved');
});

test('chargeTrip: two concurrent attempts with the same (tripId, key) yield exactly one effective charge', async () => {
  await reset();
  const tripId = randomUUID();
  let calls = 0;
  const provider = {
    async charge() {
      calls += 1;
      // Yield to maximize the chance both transactions are in flight.
      await sleep(20);
      return { outcome: 'approved', providerReference: `sim_${calls}` };
    },
  };
  const results = await Promise.all([
    chargeTrip({ tripId, amount: sampleAmount, idempotencyKey: 'race-key' }, { provider, store }),
    chargeTrip({ tripId, amount: sampleAmount, idempotencyKey: 'race-key' }, { provider, store }),
    chargeTrip({ tripId, amount: sampleAmount, idempotencyKey: 'race-key' }, { provider, store }),
  ]);
  const freshCount = results.filter((r) => !r.idempotentReplay).length;
  const replayCount = results.filter((r) => r.idempotentReplay).length;
  assert.equal(freshCount, 1, 'exactly one of the concurrent attempts should insert');
  assert.equal(replayCount, 2);
  assert.equal(calls, 1, 'provider must be called at most once');

  const stored = await orders.findByTripId(tripId);
  assert.equal(stored.status, 'captured');
  const history = await events.listByPaymentOrder(stored.id);
  assert.equal(history.length, 1);
  assert.equal(history[0].outcome, 'approved');
  for (const r of results) {
    assert.equal(r.event.id, history[0].id, 'all attempts converge on the same event id');
  }
});

test('chargeTrip: a second attempt with a different key records a second history row', async () => {
  await reset();
  const tripId = randomUUID();
  const approving = new SimulatedPaymentProvider({ outcomesByTripId: { [tripId]: 'approved' } });
  const declining = new SimulatedPaymentProvider({ outcomesByTripId: { [tripId]: 'declined' } });
  await chargeTrip({ tripId, amount: sampleAmount, idempotencyKey: 'key-a' }, { provider: approving, store });
  await chargeTrip({ tripId, amount: sampleAmount, idempotencyKey: 'key-b' }, { provider: declining, store });
  const stored = await orders.findByTripId(tripId);
  const history = await events.listByPaymentOrder(stored.id);
  assert.equal(history.length, 2);
  assert.equal(stored.status, 'captured', 'status does not regress from captured on a later decline');
});

test('chargeTrip: timeout outcome keeps the order pending so a later retry can approve it', async () => {
  await reset();
  const tripId = randomUUID();
  const timeoutProvider = new SimulatedPaymentProvider({ outcomesByTripId: { [tripId]: 'timeout' } });
  const approveProvider = new SimulatedPaymentProvider({ outcomesByTripId: { [tripId]: 'approved' } });
  await chargeTrip({ tripId, amount: sampleAmount, idempotencyKey: 'key-1' }, { provider: timeoutProvider, store });
  let stored = await orders.findByTripId(tripId);
  assert.equal(stored.status, 'pending');
  await chargeTrip({ tripId, amount: sampleAmount, idempotencyKey: 'key-2' }, { provider: approveProvider, store });
  stored = await orders.findByTripId(tripId);
  assert.equal(stored.status, 'captured');
  const history = await events.listByPaymentOrder(stored.id);
  assert.equal(history.length, 2);
});
