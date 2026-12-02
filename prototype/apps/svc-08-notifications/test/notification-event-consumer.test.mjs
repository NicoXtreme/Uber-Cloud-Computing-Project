import assert from 'node:assert/strict';
import test from 'node:test';
import { applyNotificationEvent } from '../scripts/notification-event-consumer.mjs';
import { createMessage, finishMessage, NotificationError } from '../dist/domain/notifications.js';

const event = {
  version: 1, eventId: 'payment-event', correlationId: 'ride-1', occurredAt: '2026-12-02T12:00:00Z',
  type: 'PaymentCaptured', source: 'svc-06',
  data: { paymentId: 'payment-1', tripId: 'trip-1', riderId: 'rider-1', amount: { amountMinor: 7000, currency: 'COP' } },
};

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
  assert.equal(await applyNotificationEvent({ ...event, source: 'svc-04' }, dependencies), 'invalid');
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
