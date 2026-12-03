import assert from 'node:assert/strict';
import test from 'node:test';
import { createApp } from '../dist/app.js';
import { InMemoryOfferStore } from './support/in-memory-offer-store.mjs';

test('offer accept is atomic: only one concurrent acceptance wins for same request', async () => {
  let now = 1_000_000;
  const store = new InMemoryOfferStore(() => now);
  await store.create({ id: 'offer-1', rideRequestId: 'req-1', driverId: 'driver-a', ttlSeconds: 30 });
  await store.create({ id: 'offer-2', rideRequestId: 'req-1', driverId: 'driver-b', ttlSeconds: 30 });

  const results = await Promise.allSettled([
    store.accept('offer-1', 'driver-a'),
    store.accept('offer-2', 'driver-b'),
  ]);
  const fulfilled = results.filter((r) => r.status === 'fulfilled');
  const rejected = results.filter((r) => r.status === 'rejected');
  assert.equal(fulfilled.length, 1);
  assert.equal(rejected.length, 1);
  assert.equal(fulfilled[0].value.status, 'accepted');
});

test('expired offer is rejected on accept', async () => {
  let now = 1_000_000;
  const store = new InMemoryOfferStore(() => now);
  await store.create({ id: 'offer-1', rideRequestId: 'req-1', driverId: 'driver-a', ttlSeconds: 10 });
  now += 11_000;
  await assert.rejects(() => store.accept('offer-1', 'driver-a'), (e) => e && e.code === 'conflict');
  const offer = await store.get('offer-1');
  assert.equal(offer.status, 'expired');
});

test('GET /v1/drivers/:driverId/offers/current and accept/reject routes work', async () => {
  const store = new InMemoryOfferStore();
  await store.create({ id: 'offer-1', rideRequestId: 'req-1', driverId: 'driver-a', ttlSeconds: 30 });
  const app = createApp({ offerStore: store });
  const server = app.listen(0);
  const { port } = server.address();
  try {
    let res = await globalThis.fetch(`http://127.0.0.1:${port}/v1/drivers/driver-a/offers/current`);
    assert.equal(res.status, 200);
    let body = await res.json();
    assert.equal(body.id, 'offer-1');

    res = await globalThis.fetch(`http://127.0.0.1:${port}/v1/offers/offer-1/accept`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ driverId: 'driver-a' }),
    });
    assert.equal(res.status, 200);
    body = await res.json();
    assert.equal(body.status, 'accepted');
  } finally { server.close(); }
});