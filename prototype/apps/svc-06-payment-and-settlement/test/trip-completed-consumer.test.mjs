import assert from 'node:assert/strict';
import test from 'node:test';
import { processTripCompletedMessage } from '../scripts/trip-completed-consumer.mjs';

const trip = {
  version: 1, type: 'TripCompleted', source: 'svc-04',
  eventId: 'tc-1', correlationId: 'corr-1', occurredAt: '2026-12-03T10:00:00Z',
  data: {
    tripId: '11111111-2222-3333-4444-555555555555',
    requestId: '22222222-3333-4444-5555-666666666666',
    riderId: '33333333-4444-5555-6666-777777777777',
    driverId: '44444444-5555-6666-7777-888888888888',
    completedAt: '2026-12-03T10:00:00Z', distanceMeters: 0, durationSeconds: 300,
  },
};

test('publishes result event when handler processes a fresh event', async () => {
  const published = [];
  const result = await processTripCompletedMessage({
    body: JSON.stringify(trip),
    handler: async () => ({ status: 'processed', idempotentReplay: false, event: { type: 'PaymentCaptured' } }),
    publish: async (event) => { published.push(event); },
  });
  assert.equal(result, 'captured');
  assert.equal(published.length, 1);
});

test('skips publish when handler reports idempotentReplay', async () => {
  const published = [];
  const result = await processTripCompletedMessage({
    body: JSON.stringify(trip),
    handler: async () => ({ status: 'processed', idempotentReplay: true, event: { type: 'PaymentCaptured' } }),
    publish: async (event) => { published.push(event); },
  });
  assert.equal(result, 'captured');
  assert.equal(published.length, 0);
});

test('returns failed status when handler emits PaymentFailed', async () => {
  const result = await processTripCompletedMessage({
    body: JSON.stringify(trip),
    handler: async () => ({ status: 'processed', idempotentReplay: false, event: { type: 'PaymentFailed' } }),
    publish: async () => {},
  });
  assert.equal(result, 'failed');
});

test('invalid JSON is reported without invoking handler or publish', async () => {
  let handlerCalls = 0;
  const result = await processTripCompletedMessage({
    body: 'not json',
    handler: async () => { handlerCalls += 1; return { status: 'processed', idempotentReplay: false, event: { type: 'PaymentCaptured' } }; },
    publish: async () => {},
  });
  assert.equal(result, 'invalid');
  assert.equal(handlerCalls, 0);
});

test('propagates publish failure so the message stays unacknowledged', async () => {
  await assert.rejects(() => processTripCompletedMessage({
    body: JSON.stringify(trip),
    handler: async () => ({ status: 'processed', idempotentReplay: false, event: { type: 'PaymentCaptured' } }),
    publish: async () => { throw new Error('sqs down'); },
  }), /sqs down/);
});
