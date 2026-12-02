import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { URL } from 'node:url';
import { createApp } from '../dist/app.js';
import { chargeTrip } from '../dist/application/charge-trip.js';
import { SimulatedPaymentProvider } from '../dist/infrastructure/simulated-payment-provider.js';
import { createInMemoryStore } from '../test-support/in-memory-charge-store.mjs';

const tripId = '22222222-3333-4444-5555-666666666666';
const sampleAmount = { amountMinor: 1_870_000, currency: 'COP' };

async function verifyTestBearer(token) {
  if (token === 'rider-token') return { subject: 'rider-001', role: 'rider' };
  if (token === 'admin-token') return { subject: 'admin-001', role: 'admin' };
  return null;
}

async function setup(t, { seed = true } = {}) {
  const { store, orders, events } = createInMemoryStore();
  const provider = new SimulatedPaymentProvider({ outcomesByTripId: { [tripId]: 'approved' } });
  if (seed) {
    await chargeTrip(
      { tripId, amount: sampleAmount, idempotencyKey: 'seed-key' },
      { provider, store },
    );
  }
  const app = createApp({ orders, events, verifyBearerToken: verifyTestBearer });
  const server = app.listen(0, '127.0.0.1');
  t.after(() => new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  }));
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;
  return { origin, store, orders, events, provider };
}

test('GET /v1/payments/:tripId returns 200 for an authenticated caller', async (t) => {
  const { origin } = await setup(t);
  const response = await globalThis.fetch(new URL(`/v1/payments/${tripId}`, origin), {
    headers: { Authorization: 'Bearer rider-token' },
  });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.tripId, tripId);
  assert.equal(body.status, 'captured');
  assert.equal(body.amount.currency, 'COP');
});

test('GET /v1/payments/:tripId returns 401 without a bearer and 404 for an unknown trip', async (t) => {
  const { origin } = await setup(t);
  const unauth = await globalThis.fetch(new URL(`/v1/payments/${tripId}`, origin));
  assert.equal(unauth.status, 401);
  assert.equal(unauth.headers.get('www-authenticate'), 'Bearer');

  const unknown = await globalThis.fetch(new URL('/v1/payments/00000000-0000-0000-0000-000000000000', origin), {
    headers: { Authorization: 'Bearer rider-token' },
  });
  assert.equal(unknown.status, 404);
});

test('GET /v1/payments/:tripId/history exposes the event log in chronological order', async (t) => {
  const { origin, store, orders } = await setup(t);
  const provider = new SimulatedPaymentProvider({ outcomesByTripId: { [tripId]: 'declined' } });
  await chargeTrip({ tripId, amount: sampleAmount, idempotencyKey: 'seed-key-2' }, { provider, store });

  const response = await globalThis.fetch(new URL(`/v1/payments/${tripId}/history`, origin), {
    headers: { Authorization: 'Bearer admin-token' },
  });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.tripId, tripId);
  assert.equal(body.events.length, 2);
  assert.equal(body.events[0].eventType, 'charge');
  assert.equal(body.events[0].outcome, 'approved');
  assert.equal(body.events[1].outcome, 'declined');
  assert.equal(body.events[1].declineReason, 'insufficient_funds');

  const order = await orders.findByTripId(tripId);
  assert.ok(order);
});

test('GET /v1/payments/:tripId/history 404 for unknown trip and 401 without bearer', async (t) => {
  const { origin } = await setup(t);
  const unauth = await globalThis.fetch(new URL(`/v1/payments/${tripId}/history`, origin));
  assert.equal(unauth.status, 401);
  const unknown = await globalThis.fetch(new URL('/v1/payments/00000000-0000-0000-0000-000000000000/history', origin), {
    headers: { Authorization: 'Bearer rider-token' },
  });
  assert.equal(unknown.status, 404);
});

test('invalid bearer tokens are rejected as 401', async (t) => {
  const { origin } = await setup(t);
  const response = await globalThis.fetch(new URL(`/v1/payments/${tripId}`, origin), {
    headers: { Authorization: 'Bearer nope' },
  });
  assert.equal(response.status, 401);
});
