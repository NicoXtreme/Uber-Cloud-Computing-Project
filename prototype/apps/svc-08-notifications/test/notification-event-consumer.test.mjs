import assert from 'node:assert/strict';
import test from 'node:test';
import { applyNotificationEvent, pollNotificationEvents } from '../scripts/notification-event-consumer.mjs';
import { InvalidMessageError } from '../../../packages/messaging/dist/index.js';
import { createMessage, finishMessage, NotificationError } from '../dist/domain/notifications.js';

const event = {
  version: 1, eventId: 'payment-event', correlationId: 'ride-1', occurredAt: '2026-12-02T12:00:00Z',
  type: 'PaymentCaptured', source: 'svc-06',
  data: { paymentId: 'payment-1', tripId: 'trip-1', riderId: 'rider-1', amount: { amountMinor: 7000, currency: 'COP' } },
};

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

test('notifies enabled channels and preserves the terminal result on redelivery', async () => {
  const records = new Map();
  let deliveries = 0;
  const dependencies = {
    preferences: { get: async () => ({ email: true, sms: false, push: false }) },
    logs: {
      async create(access, input, at) {
        if (records.has(input.id)) throw new NotificationError('conflict', 'Duplicate test record.');
        const record = createMessage(access, input, at);
        records.set(input.id, record);
        return record;
      },
      async recordResult(_access, id, _revision, status) {
        const record = finishMessage(records.get(id), status);
        records.set(id, record);
        return record;
      },
      findById: async (_access, id) => records.get(id),
    },
    provider: { async deliver() { deliveries++; return 'delivered'; } },
  };
  await assert.rejects(applyNotificationEvent({ ...event, source: 'svc-04' }, dependencies), InvalidMessageError);
  assert.equal(await applyNotificationEvent(event, dependencies), 'processed');
  assert.equal(await applyNotificationEvent(event, dependencies), 'processed');
  assert.equal(deliveries, 1);
  assert.equal(records.size, 1);
  const [message] = records.values();
  assert.equal(message.channel, 'email');
  assert.equal(message.correlationId, event.correlationId);
  assert.equal(message.recipientId, event.data.riderId);
  assert.equal(message.status, 'delivered');
});

test('permanent delivery failures are acknowledged and stored; provider is not called again on redelivery', async () => {
  let record;
  let deliveries = 0;
  const idempotencyStore = makeIdempotencyStore();
  const dependencies = {
    preferences: { get: async () => ({ email: true, sms: false, push: false }) },
    logs: {
      async create(access, input, at) {
        if (record) throw new NotificationError('conflict', 'Duplicate test record.');
        record = createMessage(access, input, at);
        return record;
      },
      async recordResult(_access, _id, _revision, status) {
        record = finishMessage(record, status);
        return record;
      },
      findById: async (_access, id) => record?.id === id ? record : null,
    },
    provider: { async deliver() { deliveries++; return 'failed'; } },
  };
  const deletedHandles = [];
  const changes = [];
  const sqs = async (operation, input) => {
    if (operation === 'GetQueueUrl') return { QueueUrl: input.QueueName === 'svc-08-events' ? 'queue' : 'dlq' };
    if (operation === 'ReceiveMessage') return {
      Messages: [{
        Body: JSON.stringify(event), ReceiptHandle: 'receipt',
        Attributes: { ApproximateReceiveCount: String(deletedHandles.length + changes.length + 1) },
      }],
    };
    if (operation === 'DeleteMessage') { deletedHandles.push(input.ReceiptHandle); return {}; }
    if (operation === 'ChangeMessageVisibility') { changes.push(input.VisibilityTimeout); return {}; }
    assert.fail(`Unexpected SQS operation: ${operation}`);
  };

  // First delivery: provider is called once, record stored as 'failed', message acknowledged
  await pollNotificationEvents(sqs, dependencies, idempotencyStore);
  assert.equal(deliveries, 1);
  assert.equal(record.status, 'failed');
  assert.equal(deletedHandles.length, 1, 'failed delivery must be acknowledged (deleted) after storing result');
  assert.equal(changes.length, 0, 'no visibility backoff for a completed (failed) delivery');

  // Second delivery (redelivery): idempotency short-circuits, provider not called again
  await pollNotificationEvents(sqs, dependencies, idempotencyStore);
  assert.equal(deliveries, 1, 'provider must not be called a second time');
  assert.equal(deletedHandles.length, 2, 'redelivery of a completed event must also be acknowledged');
});
