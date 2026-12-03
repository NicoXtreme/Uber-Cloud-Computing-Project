import assert from 'node:assert/strict';
import test from 'node:test';
import { createApp } from '../dist/app.js';
import { InMemoryAvailabilityStore } from './support/in-memory-availability-store.mjs';

test('PUT /v1/drivers/:driverId/availability stores available driver with location', async () => {
  const store = new InMemoryAvailabilityStore();
  const app = createApp({ availabilityStore: store, availabilityTtlSeconds: 60 });
  const server = app.listen(0);
  const { port } = server.address();
  try {
    const res = await globalThis.fetch(`http://127.0.0.1:${port}/v1/drivers/driver-1/availability`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ available: true, location: { latitude: 4.6, longitude: -74.08 } }),
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.available, true);
    assert.deepEqual(body.location, { latitude: 4.6, longitude: -74.08 });
    const stored = await store.get('driver-1');
    assert.equal(stored.available, true);
  } finally { server.close(); }
});

test('unavailable/expired/ineligible drivers are excluded from active candidate set', async () => {
  let now = 1_000_000;
  const store = new InMemoryAvailabilityStore(() => now);
  await store.setAvailable('a', { latitude: 1, longitude: 1 }, 10);
  await store.setAvailable('b', { latitude: 2, longitude: 2 }, 10);
  await store.setUnavailable('b');
  assert.equal(await store.isActiveAndEligible('b', true), false);

  assert.equal(await store.isActiveAndEligible('a', false), false); // ineligible
  assert.equal(await store.isActiveAndEligible('a', true), true);

  now += 11_000; // expired
  assert.equal(await store.get('a'), null);
  assert.equal(await store.isActiveAndEligible('a', true), false);
});

test('PUT availability rejects ineligible driver becoming available', async () => {
  const store = new InMemoryAvailabilityStore();
  const app = createApp({ availabilityStore: store, isDriverEligible: async () => false });
  const server = app.listen(0);
  const { port } = server.address();
  try {
    const res = await globalThis.fetch(`http://127.0.0.1:${port}/v1/drivers/driver-1/availability`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ available: true, location: { latitude: 4.6, longitude: -74.08 } }),
    });
    assert.equal(res.status, 422);
    const body = await res.json();
    assert.equal(body.error.code, 'VALIDATION_FAILED');
  } finally { server.close(); }
});