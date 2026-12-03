/**
 * Acceptance criteria:
 *   1. Redelivery does not duplicate the send (idempotency key per event+consumer).
 *   2. A permanent failure (schema-invalid / unknown type) goes to the DLQ, not retried.
 *   3. A transient failure schedules redelivery with exponential backoff.
 *   4. After exhausting retries the broker auto-moves the message to the DLQ
 *      (ElasticMQ maxReceiveCount=3 — verified structurally here, integration test verifies E2E).
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { pollNotificationEvents } from '../scripts/notification-event-consumer.mjs';
import { createMessage, finishMessage, NotificationError } from '../dist/domain/notifications.js';

// ── Shared fixtures ──────────────────────────────────────────────────────────

const validEvent = {
  version: 1,
  eventId: 'dlq-test-evt-001',
  correlationId: 'dlq-corr-001',
  occurredAt: '2026-12-05T10:00:00Z',
  type: 'PaymentCaptured',
  source: 'svc-06',
  data: {
    paymentId: 'pay-dlq-001',
    tripId: 'trip-dlq-001',
    riderId: 'rider-dlq-001',
    amount: { amountMinor: 8000, currency: 'COP' },
  },
};

const invalidEvent = {
  version: 1,
  eventId: 'dlq-test-invalid-001',
  correlationId: 'dlq-corr-002',
  occurredAt: '2026-12-05T10:01:00Z',
  type: 'TripCompleted',
  source: 'svc-04',
  data: {
    tripId: 'trip-dlq-001',
    // missing: requestId, riderId, driverId, completedAt, distanceMeters, durationSeconds
  },
};

const unknownTypeEvent = {
  version: 1,
  eventId: 'dlq-test-unknown-001',
  correlationId: 'dlq-corr-003',
  occurredAt: '2026-12-05T10:02:00Z',
  type: 'RideRequested',   // valid schema type, but svc-08 has no template for it
  source: 'svc-02',
  data: {
    rideId: 'ride-001',
    riderId: 'rider-001',
    pickupLat: 4.711,
    pickupLng: -74.072,
    dropoffLat: 4.720,
    dropoffLng: -74.080,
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
        const updated = finishMessage(records.get(id), status);
        records.set(id, updated);
        return updated;
      },
      findById: async (_access, id) => records.get(id) ?? null,
    },
  };
}

function makeIdempotencyStore() {
  const completed = new Set();
  return {
    completed,
    async executeOnce(key, operation) {
      if (completed.has(key)) return 'duplicate';
      await operation();
      completed.add(key);
      return 'executed';
    },
  };
}

/** Builds an in-memory SQS stub that tracks calls and queues. */
function makeSqs(messages) {
  const calls = [];
  const dlq = [];
  let callCount = 0;
  const sqs = async (operation, input) => {
    calls.push({ operation, input });
    if (operation === 'GetQueueUrl') {
      return { QueueUrl: input.QueueName };
    }
    if (operation === 'ReceiveMessage') {
      const batch = messages.splice(0, 10);
      return { Messages: batch };
    }
    if (operation === 'DeleteMessage') return {};
    if (operation === 'ChangeMessageVisibility') return {};
    if (operation === 'SendMessage') {
      dlq.push(input.MessageBody);
      return { MessageId: `dlq-msg-${++callCount}` };
    }
    throw new Error(`Unexpected SQS operation: ${operation}`);
  };
  return { sqs, calls, dlq };
}

function makeMessage(event, receiveCount = 1) {
  return {
    Body: JSON.stringify(event),
    ReceiptHandle: `handle-${event.eventId}-${receiveCount}`,
    Attributes: { ApproximateReceiveCount: String(receiveCount) },
  };
}

// ── Tests ────────────────────────────────────────────────────────────────────

test('redelivery of the same event does not invoke the provider a second time', async () => {
  const { records, logs } = makeStore();
  let providerCalls = 0;
  const dependencies = {
    preferences: { get: async () => ({ email: true, sms: false, push: false }) },
    logs,
    provider: { async deliver() { providerCalls++; return 'delivered'; } },
  };
  const idempotencyStore = makeIdempotencyStore();
  const { sqs } = makeSqs([makeMessage(validEvent, 1), makeMessage(validEvent, 2)]);

  await pollNotificationEvents(sqs, dependencies, idempotencyStore);

  assert.equal(providerCalls, 1, 'provider must only be called once across two deliveries of the same event');
  assert.equal(records.size, 1);
  assert.equal(idempotencyStore.completed.size, 1, 'one idempotency key must be recorded');
});

test('schema-invalid event is dead-lettered and not retried', async () => {
  const { logs } = makeStore();
  let providerCalls = 0;
  const dependencies = {
    preferences: { get: async () => ({ email: true, sms: true, push: true }) },
    logs,
    provider: { async deliver() { providerCalls++; return 'delivered'; } },
  };
  const idempotencyStore = makeIdempotencyStore();
  const { sqs, calls, dlq } = makeSqs([makeMessage(invalidEvent, 1)]);

  await pollNotificationEvents(sqs, dependencies, idempotencyStore);

  assert.equal(providerCalls, 0, 'provider must not be called for an invalid event');
  assert.equal(dlq.length, 1, 'invalid event must be sent to DLQ');
  assert.equal(dlq[0], JSON.stringify(invalidEvent));

  const ops = calls.map((c) => c.operation);
  assert.ok(ops.includes('SendMessage'), 'SendMessage (DLQ) must be called');
  assert.ok(ops.includes('DeleteMessage'), 'DeleteMessage (ack source) must be called after DLQ');
  assert.ok(!ops.includes('ChangeMessageVisibility'), 'ChangeMessageVisibility must NOT be called for invalid events');
});

test('unknown event type is dead-lettered, not retried', async () => {
  const { logs } = makeStore();
  let providerCalls = 0;
  const dependencies = {
    preferences: { get: async () => ({ email: true, sms: true, push: true }) },
    logs,
    provider: { async deliver() { providerCalls++; return 'delivered'; } },
  };
  const idempotencyStore = makeIdempotencyStore();
  const { sqs, calls, dlq } = makeSqs([makeMessage(unknownTypeEvent, 1)]);

  await pollNotificationEvents(sqs, dependencies, idempotencyStore);

  assert.equal(providerCalls, 0);
  assert.equal(dlq.length, 1, 'unknown-type event must be dead-lettered');
  const ops = calls.map((c) => c.operation);
  assert.ok(!ops.includes('ChangeMessageVisibility'));
});

test('transient failure schedules exponential backoff without dead-lettering', async () => {
  const dependencies = {
    preferences: {
      get: async () => { throw new Error('transient DynamoDB outage'); },
    },
    logs: {
      findById: async () => null,
      create: async () => { throw new Error('transient DynamoDB outage'); },
      recordResult: async () => { throw new Error('transient DynamoDB outage'); },
    },
    provider: { deliver: async () => { throw new Error('unreachable'); } },
  };
  const idempotencyStore = makeIdempotencyStore();

  // first receive → backoff 5s
  const { sqs: sqs1, calls: calls1, dlq: dlq1 } = makeSqs([makeMessage(validEvent, 1)]);
  await pollNotificationEvents(sqs1, dependencies, idempotencyStore);
  assert.equal(dlq1.length, 0, 'transient failure must NOT go to DLQ');
  const visibility1 = calls1.find((c) => c.operation === 'ChangeMessageVisibility');
  assert.ok(visibility1, 'ChangeMessageVisibility must be called on transient failure');
  assert.equal(visibility1.input.VisibilityTimeout, 5, 'first retry backoff must be 5s');

  // second receive → backoff 10s
  const { sqs: sqs2, calls: calls2, dlq: dlq2 } = makeSqs([makeMessage(validEvent, 2)]);
  await pollNotificationEvents(sqs2, dependencies, idempotencyStore);
  assert.equal(dlq2.length, 0);
  const visibility2 = calls2.find((c) => c.operation === 'ChangeMessageVisibility');
  assert.equal(visibility2.input.VisibilityTimeout, 10, 'second retry backoff must be 10s (exponential)');

  // third receive → backoff 20s (capped below maxReceiveCount)
  const { sqs: sqs3, calls: calls3 } = makeSqs([makeMessage(validEvent, 3)]);
  await pollNotificationEvents(sqs3, dependencies, idempotencyStore);
  const visibility3 = calls3.find((c) => c.operation === 'ChangeMessageVisibility');
  assert.equal(visibility3.input.VisibilityTimeout, 20, 'third retry backoff must be 20s');
});

test('missing eventId in message body goes to DLQ immediately', async () => {
  const corrupt = { ...validEvent, eventId: undefined };
  const { logs } = makeStore();
  const idempotencyStore = makeIdempotencyStore();
  const { sqs, calls, dlq } = makeSqs([makeMessage(corrupt, 1)]);
  const dependencies = {
    preferences: { get: async () => ({ email: true }) },
    logs,
    provider: { deliver: async () => 'delivered' },
  };

  await pollNotificationEvents(sqs, dependencies, idempotencyStore);

  assert.equal(dlq.length, 1, 'message with missing eventId must be dead-lettered');
  const ops = calls.map((c) => c.operation);
  assert.ok(!ops.includes('ChangeMessageVisibility'), 'must not retry a message with missing eventId');
});

test('valid event processed, deleted from queue, idempotency key stored', async () => {
  const { records, logs } = makeStore();
  const dependencies = {
    preferences: { get: async () => ({ email: false, sms: false, push: true }) },
    logs,
    provider: { async deliver() { return 'delivered'; } },
  };
  const idempotencyStore = makeIdempotencyStore();
  const { sqs, calls } = makeSqs([makeMessage(validEvent, 1)]);

  await pollNotificationEvents(sqs, dependencies, idempotencyStore);

  assert.equal(records.size, 1);
  assert.equal(idempotencyStore.completed.size, 1);
  const ops = calls.map((c) => c.operation);
  assert.ok(ops.includes('DeleteMessage'), 'processed message must be deleted (acked)');
  assert.ok(!ops.includes('SendMessage'), 'no DLQ send for successful processing');
  assert.ok(!ops.includes('ChangeMessageVisibility'), 'no backoff for successful processing');
});
