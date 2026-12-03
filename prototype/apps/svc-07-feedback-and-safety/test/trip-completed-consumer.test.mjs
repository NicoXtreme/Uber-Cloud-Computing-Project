import assert from 'node:assert/strict';
import test from 'node:test';
import { adaptTripCompleted } from '../scripts/trip-completed-consumer.mjs';

test('adapts svc-04 envelope to the handler shape', () => {
  const adapted = adaptTripCompleted({
    version: 1, type: 'TripCompleted', source: 'svc-04',
    eventId: 'tc-1', correlationId: 'corr-1', occurredAt: '2026-12-03T10:00:00Z',
    data: {
      tripId: 't-1', requestId: 'r-1', riderId: 'rd-1', driverId: 'dr-1',
      completedAt: '2026-12-03T10:00:00Z', distanceMeters: 0, durationSeconds: 120,
    },
  });
  assert.equal(adapted.eventType, 'TripCompleted');
  assert.equal(adapted.producer, 'svc-04');
  assert.equal(adapted.payload.rideRequestId, 'r-1');
  assert.equal(adapted.payload.durationSeconds, 120);
});

test('returns null for unrelated events', () => {
  assert.equal(adaptTripCompleted({ type: 'RideMatched', source: 'svc-03', data: {} }), null);
  assert.equal(adaptTripCompleted({ type: 'TripCompleted', source: 'svc-02', data: {} }), null);
  assert.equal(adaptTripCompleted(null), null);
});

test('returns null when required payload fields are missing', () => {
  assert.equal(adaptTripCompleted({
    type: 'TripCompleted', source: 'svc-04', eventId: 'x', correlationId: 'y', occurredAt: 'z',
    data: { tripId: 't', riderId: 'r', driverId: 'd' },
  }), null);
});
