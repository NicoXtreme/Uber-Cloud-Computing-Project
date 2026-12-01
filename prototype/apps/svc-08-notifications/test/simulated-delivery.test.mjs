import assert from 'node:assert/strict';
import test from 'node:test';
import { deliverNotification } from '../dist/application/deliver-notification.js';
import { createMessage, defaultPreferences, finishMessage, NotificationError } from '../dist/domain/notifications.js';
import { SimulatedDeliveryProvider } from '../dist/infrastructure/simulated-delivery-provider.js';
import { emailOnly, notificationInput } from '../test-support/fixtures.mjs';

const access = { recipientId: 'delivery-unit-recipient' };
const request = { ...notificationInput(), ...access };

test('missing or disabled preferences skip delivery without a log or provider call', async () => {
  for (const flags of [defaultPreferences(access), { ...defaultPreferences(access), ...emailOnly }]) {
    const result = await deliverNotification(request, {
      preferences: { get: async (recipient) => { assert.deepEqual(recipient, access); return flags; } },
      logs: { create: () => assert.fail('Unexpected log'), recordResult: () => assert.fail('Unexpected result') },
      provider: { deliver: () => assert.fail('Unexpected delivery') },
    });
    assert.deepEqual(result, { status: 'skipped', notificationId: request.id, correlationId: request.correlationId });
  }
});

test('enabled channels create a pending log before recording the simulator outcome', async () => {
  const simulator = new SimulatedDeliveryProvider({ sms: 'failed' });
  for (const channel of ['email', 'sms', 'push']) {
    let pending;
    let completed = false;
    const expected = channel === 'sms' ? 'failed' : 'delivered';
    const result = await deliverNotification({ ...request, channel }, {
      preferences: { get: async () => ({ email: true, sms: true, push: true }) },
      logs: {
        async create(recipient, input, now) {
          pending = createMessage(recipient, input, now);
          return pending;
        },
        async recordResult(recipient, id, revision, status) {
          assert.ok(completed);
          assert.deepEqual(recipient, access);
          assert.equal(id, request.id);
          assert.equal(revision, 0);
          assert.equal(status, expected);
          return finishMessage(pending, status);
        },
      },
      provider: {
        async deliver(message) {
          assert.equal(message, pending);
          assert.equal(message.status, 'pending');
          const outcome = await simulator.deliver(message);
          completed = true;
          return outcome;
        },
      },
    });
    assert.equal(result.status, expected);
    assert.equal(result.message.correlationId, request.correlationId);
    assert.equal(result.message.attemptCount, 1);
  }
});

test('provider exceptions are recorded as failure and log errors remain typed', async () => {
  const error = new NotificationError('storage_failure', 'Could not record the delivery result.');
  const result = await deliverNotification(request, {
    preferences: { get: async () => ({ push: true }) },
    logs: {
      create: async (...args) => createMessage(...args),
      recordResult: async (_access, _id, _revision, status) => finishMessage(createMessage(access, request), status),
    },
    provider: { deliver: async () => { throw new Error('private provider detail'); } },
  });
  assert.equal(result.status, 'failed');
  assert.ok(!JSON.stringify(result).includes('private provider detail'));
  await assert.rejects(deliverNotification(request, {
    preferences: { get: async () => ({ push: true }) },
    logs: {
      create: async (...args) => createMessage(...args),
      recordResult: async () => { throw error; },
    },
    provider: new SimulatedDeliveryProvider(),
  }), (failure) => failure === error);
});
