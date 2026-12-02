import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import process from 'node:process';
import test from 'node:test';
import { DeleteCommand } from '@aws-sdk/lib-dynamodb';
import { createLocalSqs, publishLocalEvent } from '../../../infra/local/elasticmq/routing.mjs';
import { createNotificationDocumentClient, notificationTable } from '../dist/infrastructure/dynamodb.js';
import { DynamoDbMessageLogRepository } from '../dist/infrastructure/message-log-repository.js';
import { DynamoDbNotificationPreferencesRepository } from '../dist/infrastructure/notification-preferences-repository.js';
import { SimulatedDeliveryProvider } from '../dist/infrastructure/simulated-delivery-provider.js';
import { pollNotificationEvents } from '../scripts/notification-event-consumer.mjs';

test('ElasticMQ redelivery leaves one recipient-scoped DynamoDB notification for the enabled channel', async (t) => {
  const recipientId = randomUUID();
  const access = { recipientId };
  const client = createNotificationDocumentClient();
  const logs = new DynamoDbMessageLogRepository(client);
  const preferences = new DynamoDbNotificationPreferencesRepository(client);
  const simulator = new SimulatedDeliveryProvider();
  const sqs = createLocalSqs(process.env.SQS_ENDPOINT ?? 'http://127.0.0.1:9324');
  let calls = 0;
  const keys = [`preferences#${recipientId}`];
  t.after(async () => {
    try {
      await Promise.all(keys.map((notification_id) => client.send(new DeleteCommand({
        TableName: notificationTable, Key: { notification_id },
      }))));
    } finally {
      client.destroy();
    }
  });
  await preferences.save(access, { email: false, sms: false, push: true }, null);
  const event = {
    version: 1, eventId: randomUUID(), occurredAt: new Date().toISOString(),
    type: 'PaymentCaptured', source: 'svc-06', correlationId: 'payment-test',
    data: { paymentId: 'payment-1', tripId: 'trip-1', riderId: recipientId, amount: { amountMinor: 100, currency: 'COP' } },
  };
  const deps = { logs, preferences, provider: { deliver(message) { calls++; return simulator.deliver(message); } } };
  for (let count = 0; count < 2; count++) {
    await publishLocalEvent(sqs, event);
    await pollNotificationEvents(sqs, deps);
  }
  const { items } = await logs.list(access);
  keys.push(...items.map(({ id }) => id));
  assert.equal(items.length, 1);
  assert.equal(calls, 1);
  assert.equal(items[0].channel, 'push');
  assert.equal(items[0].status, 'delivered');
  assert.equal(items[0].correlationId, event.correlationId);
});

test('ElasticMQ redrives a permanent failure without a second provider attempt', async (t) => {
  const recipientId = randomUUID();
  const access = { recipientId };
  const client = createNotificationDocumentClient();
  const logs = new DynamoDbMessageLogRepository(client);
  const preferences = new DynamoDbNotificationPreferencesRepository(client);
  const sqs = createLocalSqs(process.env.SQS_ENDPOINT ?? 'http://127.0.0.1:9324');
  const keys = [`preferences#${recipientId}`];
  t.after(async () => {
    try {
      await Promise.all(keys.map((notification_id) => client.send(new DeleteCommand({
        TableName: notificationTable, Key: { notification_id },
      }))));
    } finally { client.destroy(); }
  });
  await preferences.save(access, { email: true, sms: false, push: false }, null);
  const event = {
    version: 1, eventId: randomUUID(), occurredAt: new Date().toISOString(),
    type: 'PaymentFailed', source: 'svc-06', correlationId: 'payment-redrive-test',
    data: { paymentId: 'payment-1', tripId: 'trip-1', riderId: recipientId, failureCode: 'DECLINED' },
  };
  let calls = 0;
  const dependencies = { logs, preferences, provider: { async deliver() { calls++; return 'failed'; } } };
  const delays = [];
  async function immediateVisibility(operation, input) {
    if (operation === 'ChangeMessageVisibility') {
      delays.push(input.VisibilityTimeout);
      return sqs(operation, { ...input, VisibilityTimeout: 0 });
    }
    return sqs(operation, input);
  }
  await publishLocalEvent(sqs, event);
  for (let attempt = 0; attempt < 4; attempt++) await pollNotificationEvents(immediateVisibility, dependencies);
  const { QueueUrl } = await sqs('GetQueueUrl', { QueueName: 'svc-08-dlq' });
  const { Messages = [] } = await sqs('ReceiveMessage', { QueueUrl, WaitTimeSeconds: 2 });
  assert.equal(Messages.length, 1);
  assert.deepEqual(JSON.parse(Messages[0].Body), event);
  await sqs('DeleteMessage', { QueueUrl, ReceiptHandle: Messages[0].ReceiptHandle });
  const { items } = await logs.list(access);
  keys.push(...items.map(({ id }) => id));
  assert.equal(calls, 1);
  assert.deepEqual(delays, [5, 10, 20]);
  assert.equal(items.length, 1);
  assert.equal(items[0].status, 'failed');
});
