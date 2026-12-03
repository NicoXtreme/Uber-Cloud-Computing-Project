/**
 * Acceptance criteria:
 *   1. A valid trip or payment event generates a simulated delivery record for each enabled channel.
 *   2. A disabled preference prevents delivery — no log is created and the provider is never called.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { applyNotificationEvent } from '../scripts/notification-event-consumer.mjs';
import { createMessage, finishMessage, NotificationError } from '../dist/domain/notifications.js';

// ── Shared event fixtures ────────────────────────────────────────────────────

const tripCompleted = {
  version: 1,
  eventId: 'trip-evt-001',
  correlationId: 'ride-abc',
  occurredAt: '2026-12-02T14:00:00Z',
  type: 'TripCompleted',
  source: 'svc-04',
  data: {
    tripId: 'trip-001',
    requestId: 'req-001',
    riderId: 'rider-001',
    driverId: 'driver-001',
    completedAt: '2026-12-02T14:00:00Z',
    distanceMeters: 5000,
    durationSeconds: 600,
  },
};

const paymentCaptured = {
  version: 1,
  eventId: 'pay-evt-001',
  correlationId: 'ride-abc',
  occurredAt: '2026-12-02T14:01:00Z',
  type: 'PaymentCaptured',
  source: 'svc-06',
  data: {
    paymentId: 'pay-001',
    tripId: 'trip-001',
    riderId: 'rider-001',
    amount: { amountMinor: 15000, currency: 'COP' },
  },
};

// ── Helpers ──────────────────────────────────────────────────────────────────

function makeStore() {
  const records = new Map();
  return {
    records,
    logs: {
      async create(access, input, at) {
        if (records.has(input.id)) throw new NotificationError('conflict', 'Duplicate notification ID.');
        const record = createMessage(access, input, at);
        records.set(input.id, record);
        return record;
      },
      async recordResult(_access, id, _revision, status) {
        const current = records.get(id);
        const updated = finishMessage(current, status);
        records.set(id, updated);
        return updated;
      },
      findById: async (_access, id) => records.get(id) ?? null,
    },
  };
}

// ── Tests ────────────────────────────────────────────────────────────────────

test('TripCompleted event delivers to every enabled channel and stores terminal records', async () => {
  const { records, logs } = makeStore();
  let providerCalls = 0;
  const dependencies = {
    preferences: { get: async () => ({ email: true, sms: true, push: false }) },
    logs,
    provider: { async deliver() { providerCalls++; return 'delivered'; } },
  };

  const result = await applyNotificationEvent(tripCompleted, dependencies);
  assert.equal(result, 'processed');

  // Two channels enabled (email + sms), push disabled → 2 deliveries
  assert.equal(providerCalls, 2);
  assert.equal(records.size, 2);

  for (const message of records.values()) {
    assert.equal(message.status, 'delivered');
    assert.equal(message.type, 'TripCompleted');
    assert.equal(message.recipientId, tripCompleted.data.riderId);
    assert.equal(message.correlationId, tripCompleted.correlationId);
    assert.ok(['email', 'sms'].includes(message.channel), `unexpected channel: ${message.channel}`);
  }
});

test('PaymentCaptured event delivers to every enabled channel', async () => {
  const { records, logs } = makeStore();
  let providerCalls = 0;
  const dependencies = {
    preferences: { get: async () => ({ email: false, sms: false, push: true }) },
    logs,
    provider: { async deliver() { providerCalls++; return 'delivered'; } },
  };

  const result = await applyNotificationEvent(paymentCaptured, dependencies);
  assert.equal(result, 'processed');

  assert.equal(providerCalls, 1);
  assert.equal(records.size, 1);
  const [message] = records.values();
  assert.equal(message.channel, 'push');
  assert.equal(message.status, 'delivered');
  assert.equal(message.type, 'PaymentCaptured');
});

test('disabled preference for all channels skips delivery — no log is created', async () => {
  const { records, logs } = makeStore();
  let providerCalls = 0;
  const dependencies = {
    preferences: { get: async () => ({ email: false, sms: false, push: false }) },
    logs,
    provider: { async deliver() { providerCalls++; return 'delivered'; } },
  };

  const result = await applyNotificationEvent(tripCompleted, dependencies);

  // Event is processed (not an error), but no delivery occurred
  assert.equal(result, 'processed');
  assert.equal(providerCalls, 0, 'provider must not be called when all channels are disabled');
  assert.equal(records.size, 0, 'no log record must be created when all channels are disabled');
});

test('disabled preference for one channel only delivers to the enabled channels', async () => {
  const { records, logs } = makeStore();
  let providerCalls = 0;
  const dependencies = {
    preferences: { get: async () => ({ email: true, sms: false, push: false }) },
    logs,
    provider: { async deliver() { providerCalls++; return 'delivered'; } },
  };

  const result = await applyNotificationEvent(paymentCaptured, dependencies);
  assert.equal(result, 'processed');

  // Only email enabled
  assert.equal(providerCalls, 1);
  assert.equal(records.size, 1);
  const [message] = records.values();
  assert.equal(message.channel, 'email');
});

test('provider failure returns failed status and stores a failed record', async () => {
  const { records, logs } = makeStore();
  const dependencies = {
    preferences: { get: async () => ({ email: true, sms: false, push: false }) },
    logs,
    provider: { async deliver() { return 'failed'; } },
  };

  const result = await applyNotificationEvent(tripCompleted, dependencies);
  assert.equal(result, 'failed');
  const [message] = records.values();
  assert.equal(message.status, 'failed');
});

test('redelivery of an already-processed event does not call the provider again', async () => {
  const { records, logs } = makeStore();
  let providerCalls = 0;
  const dependencies = {
    preferences: { get: async () => ({ email: true, sms: false, push: false }) },
    logs,
    provider: { async deliver() { providerCalls++; return 'delivered'; } },
  };

  await applyNotificationEvent(tripCompleted, dependencies);
  const result = await applyNotificationEvent(tripCompleted, dependencies);

  assert.equal(result, 'processed');
  assert.equal(providerCalls, 1, 'provider must not be called a second time on redelivery');
  assert.equal(records.size, 1);
});

test('invalid or unknown event types are rejected or ignored without throwing', async () => {
  const logs = { create: () => assert.fail('no create'), recordResult: () => assert.fail('no record'), findById: async () => null };
  const provider = { deliver: () => assert.fail('no deliver') };
  const preferences = { get: async () => ({ email: true, sms: true, push: true }) };
  const deps = { preferences, logs, provider };

  // Missing required schema fields → InvalidMessageError (dead-letter path)
  await assert.rejects(
    applyNotificationEvent({ type: 'TripCompleted', source: 'svc-04' }, deps),
    (error) => error.constructor.name === 'InvalidMessageError',
  );

  // Event type with no template → InvalidMessageError (dead-letter path)
  await assert.rejects(
    applyNotificationEvent({ ...tripCompleted, type: 'RideRequested', source: 'svc-02' }, deps),
    (error) => error.constructor.name === 'InvalidMessageError',
  );
});
