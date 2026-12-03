import assert from 'node:assert/strict';
import test from 'node:test';
import { createTripCompletedHandler, parseTripCompletedEvent, buildSafetyIncidentReportedEvent } from '../dist/application/trip-completed-handler.js';
import { validateEvent } from '../../../packages/contracts/dist/events/validator.js';

function makeEvent(overrides = {}) {
  return {
    schemaVersion: '1.0',
    eventId: 'evt_001',
    eventType: 'TripCompleted',
    producer: 'svc-04',
    correlationId: 'corr-001',
    occurredAt: new Date().toISOString(),
    payload: {
      tripId: 'trip_001',
      rideRequestId: 'req_001',
      riderId: 'rider_001',
      driverId: 'driver_001',
      completedAt: new Date().toISOString(),
      distanceMeters: 5000,
      durationSeconds: 600,
      finalFare: { amountMinor: 15000, currency: 'COP' },
      paymentMode: 'card',
    },
    ...overrides,
  };
}

function makeStore() {
  const completed = new Map();
  return {
    async markCompleted(tripId, riderId, driverId) {
      completed.set(tripId, { tripId, riderId, driverId });
    },
    async isCompleted(tripId) {
      return completed.has(tripId);
    },
    async get(tripId) {
      return completed.get(tripId) ?? null;
    },
    completed,
  };
}

test('parseTripCompletedEvent accepts a valid TripCompleted event', () => {
  const event = makeEvent();
  const parsed = parseTripCompletedEvent(event);
  assert.ok(parsed);
  assert.equal(parsed.eventType, 'TripCompleted');
  assert.equal(parsed.payload.tripId, 'trip_001');
});

test('parseTripCompletedEvent rejects events with wrong type or missing fields', () => {
  assert.equal(parseTripCompletedEvent(null), null);
  assert.equal(parseTripCompletedEvent({ eventType: 'RideMatched' }), null);
  assert.equal(parseTripCompletedEvent({ ...makeEvent(), eventType: 'TripStarted' }), null);
  assert.equal(parseTripCompletedEvent({ ...makeEvent(), payload: null }), null);
  assert.equal(
    parseTripCompletedEvent({ ...makeEvent(), payload: { ...makeEvent().payload, tripId: 123 } }),
    null,
  );
});

test('handler marks trip as completed and returns processed', async () => {
  const store = makeStore();
  const handler = createTripCompletedHandler({ store });

  const result = await handler(makeEvent());
  assert.equal(result.status, 'processed');
  assert.ok(store.completed.has('trip_001'));
  assert.deepEqual(store.completed.get('trip_001'), {
    tripId: 'trip_001',
    riderId: 'rider_001',
    driverId: 'driver_001',
  });
});

test('handler is idempotent — duplicate eventId returns duplicate', async () => {
  const store = makeStore();
  const processed = new Set();
  const handler = createTripCompletedHandler({
    store,
    isProcessed: async (id) => processed.has(id),
    markProcessed: async (id) => processed.add(id),
  });

  const event = makeEvent();
  assert.equal((await handler(event)).status, 'processed');
  assert.equal((await handler(event)).status, 'duplicate');
  assert.equal(store.completed.size, 1);
});

test('handler ignores events that are not TripCompleted', async () => {
  const store = makeStore();
  const handler = createTripCompletedHandler({ store });

  const result = await handler({ eventType: 'RideMatched', producer: 'svc-03' });
  assert.equal(result.status, 'ignored');
  assert.equal(store.completed.size, 0);
});

test('markCompleted is idempotent — second call does not overwrite', async () => {
  const store = makeStore();
  const handler = createTripCompletedHandler({ store });

  await handler(makeEvent({ eventId: 'evt_001' }));
  await handler(makeEvent({ eventId: 'evt_002' }));
  assert.equal(store.completed.size, 1);
});

test('buildSafetyIncidentReportedEvent produces a valid SafetyIncidentReported event', () => {
  const event = buildSafetyIncidentReportedEvent(
    'incident_001',
    'trip_001',
    'rider_001',
    'rider',
    'harassment',
    'The driver was aggressive.',
    'corr-001',
    undefined,
    new Date('2026-11-25T14:00:00.000Z'),
  );

  assert.equal(event.eventType, 'SafetyIncidentReported');
  assert.equal(event.producer, 'svc-07');
  assert.equal(event.schemaVersion, '1.0');
  assert.equal(event.payload.incidentId, 'incident_001');
  assert.equal(event.payload.tripId, 'trip_001');
  assert.equal(event.payload.reporterId, 'rider_001');
  assert.equal(event.payload.reporterRole, 'rider');
  assert.equal(event.payload.severity, 'low');
  assert.ok(event.payload.reportedAt);

  const result = validateEvent(event);
  assert.ok(result.valid, JSON.stringify(result.errors));
});

test('SafetyIncidentReported event passes schema validation with all optional fields', () => {
  const event = buildSafetyIncidentReportedEvent(
    'incident_002',
    'trip_002',
    'driver_001',
    'driver',
    'damage',
    'Rider damaged the vehicle.',
    'corr-002',
    'evt_triggering',
    new Date('2026-11-25T15:00:00.000Z'),
  );
  const result = validateEvent(event);
  assert.ok(result.valid, JSON.stringify(result.errors));
  assert.equal(event.causationId, 'evt_triggering');
});
