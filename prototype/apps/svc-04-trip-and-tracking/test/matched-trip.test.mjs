import assert from 'node:assert/strict';
import test from 'node:test';
import { applyRideMatched, matchedTripId, pollRideMatched } from '../scripts/matched-trip-consumer.mjs';

const rideMatched = {
  version: 1,
  eventId: 'match-event-1',
  correlationId: 'ride-match-1',
  occurredAt: '2026-12-02T12:00:00.000Z',
  type: 'RideMatched',
  source: 'svc-03',
  data: {
    requestId: 'ride_001',
    riderId: 'rider_001',
    driverId: 'driver_001',
  },
};

test('RideMatched creates one deterministic trip and duplicates are ignored', async () => {
  const trips = new Map();
  const repository = {
    async findById(id) {
      return trips.get(id) ?? null;
    },
    async create(input, now) {
      const id = input.id;
      if (trips.has(id)) {
        const error = new Error('already');
        error.code = 'already_exists';
        throw error;
      }
      trips.set(id, {
        ...input,
        destination: input.destination ?? { latitude: 0, longitude: 0 },
        status: 'en_route_to_pickup',
        revision: 0,
        createdAt: now.toISOString(),
        updatedAt: now.toISOString(),
      });
    },
  };

  assert.equal(await applyRideMatched(repository, rideMatched), 'applied');
  const trip = trips.get(matchedTripId('ride_001'));
  assert.equal(trip.rideRequestId, 'ride_001');
  assert.equal(trip.riderId, 'rider_001');
  assert.equal(trip.driverId, 'driver_001');
  assert.equal(trip.status, 'en_route_to_pickup');
  assert.equal(trip.revision, 0);
  assert.equal(await applyRideMatched(repository, {
    ...rideMatched,
    eventId: 'match-event-duplicate',
  }), 'ignored');
  assert.equal(trips.size, 1);
});

test('conflicting RideMatched data does not replace an existing trip', async () => {
  const tripId = matchedTripId('ride_001');
  const repository = {
    async findById(id) {
      if (id !== tripId) return null;
      return {
        id: tripId,
        rideRequestId: 'ride_001',
        riderId: 'rider_001',
        driverId: 'driver_001',
      };
    },
    async create() {
      assert.fail('A duplicate must not create or overwrite a trip');
    },
  };
  assert.equal(await applyRideMatched(repository, {
    ...rideMatched,
    data: { ...rideMatched.data, driverId: 'driver_other' },
  }), 'invalid');
  assert.equal(await applyRideMatched(repository, rideMatched), 'ignored');
});

test('polling acknowledges applied and duplicate matches but leaves invalid payloads for redrive', async () => {
  const receipts = [];
  const sqs = async (operation, input) => {
    if (operation === 'GetQueueUrl') return { QueueUrl: 'svc-04-events' };
    if (operation === 'ReceiveMessage') return { Messages: [
      { Body: '{', ReceiptHandle: 'malformed' },
      { Body: JSON.stringify(rideMatched), ReceiptHandle: 'valid' },
    ] };
    if (operation === 'DeleteMessage') receipts.push(input.ReceiptHandle);
  };
  const repository = {
    findById: async () => null,
    async create(input) {
      return input;
    },
  };
  const result = await pollRideMatched(sqs, repository);
  assert.deepEqual(result, { applied: 1, ignored: 0, invalid: 1 });
  assert.deepEqual(receipts, ['valid']);
});
