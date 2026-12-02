import assert from 'node:assert/strict';
import test from 'node:test';
import { createRideRequestedHandler } from '../dist/application/ride-requested-handler.js';
import { InMemoryAvailabilityStore } from './support/in-memory-availability-store.mjs';
import { InMemoryOfferStore } from './support/in-memory-offer-store.mjs';

const event = {
  schemaVersion: '1.0', eventId: 'evt-1', eventType: 'RideRequested', producer: 'svc-02', correlationId: 'corr-1',
  payload: {
    rideRequestId: 'ride-1', riderId: 'rider-1',
    pickup: { latitude: 4.6097, longitude: -74.0817 },
    destination: { latitude: 4.65, longitude: -74.08 },
    serviceType: 'standard', requestedAt: '2026-11-25T14:01:00Z',
  },
};

test('RideRequested creates offer for nearest available driver and is idempotent on redelivery', async () => {
  const availability = new InMemoryAvailabilityStore();
  const offers = new InMemoryOfferStore();
  await availability.setAvailable('driver-1', { latitude: 4.61, longitude: -74.082 }, 60);
  const processed = new Set();
  const handler = createRideRequestedHandler({
    availability, offers,
    isProcessed: async (id) => processed.has(id),
    markProcessed: async (id) => { processed.add(id); },
  });

  const first = await handler(event);
  assert.equal(first.status, 'offered');
  const second = await handler(event);
  assert.equal(second.status, 'duplicate');
  assert.equal(offers.offers.size, 1);
});