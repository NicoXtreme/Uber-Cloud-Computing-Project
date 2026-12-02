import assert from 'node:assert/strict';
import test from 'node:test';
import { createApp } from '../dist/app.js';
import { InMemoryOfferStore } from './support/in-memory-offer-store.mjs';

test('accept publishes correlated RideMatched event', async () => {
  const offers = new InMemoryOfferStore();
  await offers.create({ id: 'offer-1', rideRequestId: 'ride-1', driverId: 'driver-1', ttlSeconds: 30 });
  const published = [];
  const app = createApp({
    offerStore: offers,
    publishEvent: async (e) => { published.push(e); },
    getRequestContext: async () => ({ riderId: 'rider-1', correlationId: 'corr-1', causationId: 'evt-req-1', quoteId: 'quote-1' }),
  });
  const server = app.listen(0);
  const { port } = server.address();
  try {
    const res = await fetch(`http://127.0.0.1:${port}/v1/offers/offer-1/accept`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ driverId: 'driver-1' }),
    });
    assert.equal(res.status, 200);
    assert.equal(published.length, 1);
    assert.equal(published[0].eventType, 'RideMatched');
    assert.equal(published[0].correlationId, 'corr-1');
    assert.equal(published[0].causationId, 'evt-req-1');
    assert.equal(published[0].payload.rideRequestId, 'ride-1');
    assert.equal(published[0].payload.driverId, 'driver-1');
    assert.equal(published[0].payload.authorizedQuoteId, 'quote-1');
  } finally { server.close(); }
});