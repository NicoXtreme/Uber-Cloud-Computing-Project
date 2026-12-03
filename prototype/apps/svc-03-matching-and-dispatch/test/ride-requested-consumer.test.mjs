import assert from 'node:assert/strict';
import test from 'node:test';
import { createRideRequestedHandler } from '../dist/application/ride-requested-handler.js';
import { InMemoryAvailabilityStore } from './support/in-memory-availability-store.mjs';
import { InMemoryOfferStore } from './support/in-memory-offer-store.mjs';
import { processRideRequestedMessage } from '../scripts/ride-requested-consumer.mjs';

function makeRedisStub() {
  const store = new Map();
  return {
    store,
    async set(key, value, options) {
      if (options?.NX && store.has(key)) return null;
      store.set(key, value);
      return 'OK';
    },
    async get(key) { return store.get(key) ?? null; },
    async del(key) { return store.delete(key) ? 1 : 0; },
  };
}

function makeContextStore() {
  const entries = new Map();
  return {
    entries,
    async put(id, context, ttl) { entries.set(id, { context, ttl }); },
    async get(id) { return entries.get(id)?.context ?? null; },
  };
}

const svc02Event = {
  version: 1,
  type: 'RideRequested',
  source: 'svc-02',
  eventId: 'evt-svc02-1',
  correlationId: 'corr-1',
  occurredAt: '2026-12-03T10:00:00Z',
  data: {
    requestId: 'ride-1',
    riderId: 'rider-1',
    pickup: { latitude: 4.6097, longitude: -74.0817 },
    destination: { latitude: 4.65, longitude: -74.08 },
    serviceType: 'standard',
    quote: { id: 'quote-xyz' },
  },
};

async function prepare() {
  const availability = new InMemoryAvailabilityStore();
  const offers = new InMemoryOfferStore();
  await availability.setAvailable('driver-1', { latitude: 4.61, longitude: -74.082 }, 60);
  const handler = createRideRequestedHandler({ availability, offers });
  const redis = makeRedisStub();
  const contextStore = makeContextStore();
  return { availability, offers, handler, redis, contextStore };
}

test('adapts svc-02 shape, offers a driver, and persists request context', async () => {
  const { handler, offers, redis, contextStore } = await prepare();
  const status = await processRideRequestedMessage({
    body: JSON.stringify(svc02Event), handler, redis, contextStore, contextTtlSeconds: 900,
  });
  assert.equal(status, 'offered');
  assert.equal(offers.offers.size, 1);
  assert.deepEqual(contextStore.entries.get('ride-1').context, {
    riderId: 'rider-1', correlationId: 'corr-1', causationId: 'evt-svc02-1', quoteId: 'quote-xyz',
    pickup: svc02Event.data.pickup,
  });
  assert.equal(contextStore.entries.get('ride-1').ttl, 900);
});

test('duplicate redelivery of same eventId does not create a second offer', async () => {
  const { handler, offers, redis, contextStore } = await prepare();
  const first = await processRideRequestedMessage({ body: JSON.stringify(svc02Event), handler, redis, contextStore, contextTtlSeconds: 900 });
  const second = await processRideRequestedMessage({ body: JSON.stringify(svc02Event), handler, redis, contextStore, contextTtlSeconds: 900 });
  assert.equal(first, 'offered');
  assert.equal(second, 'duplicate');
  assert.equal(offers.offers.size, 1);
});

test('releases processed claim if handler throws so retry can succeed', async () => {
  const { availability, offers, redis, contextStore } = await prepare();
  let calls = 0;
  const flakyHandler = async (event) => {
    calls += 1;
    if (calls === 1) throw new Error('transient');
    return createRideRequestedHandler({ availability, offers })(event);
  };
  await assert.rejects(() =>
    processRideRequestedMessage({ body: JSON.stringify(svc02Event), handler: flakyHandler, redis, contextStore, contextTtlSeconds: 900 }),
  /transient/);
  const retry = await processRideRequestedMessage({ body: JSON.stringify(svc02Event), handler: flakyHandler, redis, contextStore, contextTtlSeconds: 900 });
  assert.equal(retry, 'offered');
  assert.equal(offers.offers.size, 1);
});

test('returns invalid for malformed JSON bodies', async () => {
  const { handler, redis, contextStore } = await prepare();
  const status = await processRideRequestedMessage({ body: 'not json', handler, redis, contextStore, contextTtlSeconds: 900 });
  assert.equal(status, 'invalid');
});

test('returns invalid for events that are not RideRequested', async () => {
  const { handler, redis, contextStore } = await prepare();
  const status = await processRideRequestedMessage({
    body: JSON.stringify({ type: 'RideMatched', eventId: 'x', correlationId: 'y', data: {} }),
    handler, redis, contextStore, contextTtlSeconds: 900,
  });
  assert.equal(status, 'invalid');
});

test('accepts the handler-shaped event with eventType/payload (forward-compat)', async () => {
  const { handler, offers, redis, contextStore } = await prepare();
  const handlerShaped = {
    schemaVersion: '1', eventId: 'evt-h1', eventType: 'RideRequested', producer: 'svc-02', correlationId: 'corr-h1',
    payload: { rideRequestId: 'ride-h1', riderId: 'rider-h1',
      pickup: { latitude: 4.6097, longitude: -74.0817 },
      destination: { latitude: 4.65, longitude: -74.08 },
      serviceType: 'standard', requestedAt: '2026-12-03T10:00:00Z' },
  };
  const status = await processRideRequestedMessage({ body: JSON.stringify(handlerShaped), handler, redis, contextStore, contextTtlSeconds: 900 });
  assert.equal(status, 'offered');
  assert.equal(offers.offers.size, 1);
});
