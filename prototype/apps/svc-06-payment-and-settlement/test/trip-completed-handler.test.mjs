import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { URL } from 'node:url';
import { computeFareMinor, createTripCompletedHandler } from '../dist/application/trip-completed-handler.js';
import { SimulatedPaymentProvider } from '../dist/infrastructure/simulated-payment-provider.js';
import { createInMemoryStore } from '../test-support/in-memory-charge-store.mjs';
import { validatePayload } from '../../../packages/contracts/scripts/openapi.mjs';

const eventsSchema = JSON.parse(await readFile(new URL('../../../packages/contracts/events/v1.schema.json', import.meta.url), 'utf8'));

const uuidTrip = '11111111-2222-3333-4444-555555555555';
const uuidRider = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
const uuidDriver = '99999999-8888-7777-6666-555555555555';
const uuidRequest = '12345678-1234-1234-1234-123456789abc';

const fare = { baseFareMinor: 5000, ratePerSecondMinor: 100, currency: 'COP' };

function makeEvent(overrides = {}) {
  return {
    version: 1, type: 'TripCompleted', source: 'svc-04',
    eventId: 'tc-evt-1', correlationId: 'corr-trip',
    occurredAt: '2026-12-03T10:00:00Z',
    data: {
      tripId: uuidTrip, requestId: uuidRequest, riderId: uuidRider, driverId: uuidDriver,
      completedAt: '2026-12-03T10:00:00Z', distanceMeters: 0, durationSeconds: 600,
    },
    ...overrides,
  };
}

test('computeFareMinor combines base fare and per-second rate', () => {
  assert.equal(computeFareMinor(0, fare), 5000);
  assert.equal(computeFareMinor(600, fare), 65_000);
  assert.equal(computeFareMinor(-5, fare), 5000);
  assert.equal(computeFareMinor(Number.NaN, fare), 5000);
});

test('TripCompleted with approved outcome emits a PaymentCaptured matching the contract', async () => {
  const { store } = createInMemoryStore();
  const provider = new SimulatedPaymentProvider({ outcomesByTripId: { [uuidTrip]: 'approved' } });
  const handler = createTripCompletedHandler({ provider, store, fare });

  const result = await handler(makeEvent());
  assert.equal(result.status, 'processed');
  assert.equal(result.idempotentReplay, false);
  assert.equal(result.event.type, 'PaymentCaptured');
  assert.equal(result.event.source, 'svc-06');
  assert.equal(result.event.correlationId, 'corr-trip');
  assert.deepEqual(result.event.data.amount, { amountMinor: 65_000, currency: 'COP' });
  assert.equal(result.event.data.tripId, uuidTrip);
  assert.equal(result.event.data.riderId, uuidRider);
  const validation = validatePayload(eventsSchema, result.event);
  assert.equal(validation.valid, true, JSON.stringify(validation.errors));
});

test('declined outcome emits PaymentFailed with provider_declined code', async () => {
  const { store } = createInMemoryStore();
  const provider = new SimulatedPaymentProvider({ outcomesByTripId: { [uuidTrip]: 'declined' } });
  const handler = createTripCompletedHandler({ provider, store, fare });

  const result = await handler(makeEvent());
  assert.equal(result.event.type, 'PaymentFailed');
  assert.equal(result.event.data.failureCode, 'provider_declined');
  const validation = validatePayload(eventsSchema, result.event);
  assert.equal(validation.valid, true, JSON.stringify(validation.errors));
});

test('timeout outcome emits PaymentFailed with provider_timeout code', async () => {
  const { store } = createInMemoryStore();
  const provider = new SimulatedPaymentProvider({ outcomesByTripId: { [uuidTrip]: 'timeout' } });
  const handler = createTripCompletedHandler({ provider, store, fare });
  const result = await handler(makeEvent());
  assert.equal(result.event.type, 'PaymentFailed');
  assert.equal(result.event.data.failureCode, 'provider_timeout');
});

test('redelivering the same event does not charge twice and flags idempotentReplay', async () => {
  const { store } = createInMemoryStore();
  let providerCalls = 0;
  const provider = {
    async charge() {
      providerCalls += 1;
      return { outcome: 'approved', providerReference: 'ref' };
    },
  };
  const handler = createTripCompletedHandler({ provider, store, fare });
  const first = await handler(makeEvent());
  const second = await handler(makeEvent());
  assert.equal(providerCalls, 1);
  assert.equal(first.idempotentReplay, false);
  assert.equal(second.idempotentReplay, true);
  assert.equal(first.event.data.paymentId, second.event.data.paymentId);
});

test('invalid events (wrong type, missing data) return status "invalid"', async () => {
  const { store } = createInMemoryStore();
  const provider = new SimulatedPaymentProvider();
  const handler = createTripCompletedHandler({ provider, store, fare });
  assert.equal((await handler({ type: 'TripCancelled', source: 'svc-04', eventId: 'x', correlationId: 'y', data: {} })).status, 'invalid');
  assert.equal((await handler({ type: 'TripCompleted', source: 'svc-02' })).status, 'invalid');
  assert.equal((await handler(null)).status, 'invalid');
});
