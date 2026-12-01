import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import process from 'node:process';
import test from 'node:test';
import { URL } from 'node:url';
import { DeleteCommand, GetCommand } from '@aws-sdk/lib-dynamodb';
import { validatePayload } from '../../../packages/contracts/scripts/openapi.mjs';
import { createLocalSqs, queuesFor } from '../../../infra/local/elasticmq/routing.mjs';
import { createRideRequestDocumentClient } from '../dist/infrastructure/dynamodb.js';
import { DynamoDbRideRequestRepository, rideRequestTable } from '../dist/infrastructure/dynamodb-ride-request-repository.js';
import { publishPendingRideEvents } from '../scripts/ride-event-outbox.mjs';
import { newRideRequest } from '../test-support/ride-request.mjs';

test('confirmed ride survives broker unavailability and publishes the same event after publisher restart', async (t) => {
  const client = createRideRequestDocumentClient();
  const repo = new DynamoDbRideRequestRepository(client);
  const input = newRideRequest(randomUUID());
  input.quote = { ...input.quote, expiresAt: new Date(Date.now() + 60000).toISOString() };
  t.after(async () => {
    try {
      await client.send(new DeleteCommand({ TableName: rideRequestTable, Key: { request_id: input.id } }));
    } finally {
      client.destroy();
    }
  });

  const read = async () => (await client.send(new GetCommand({
    TableName: rideRequestTable, Key: { request_id: input.id }, ConsistentRead: true,
  }))).Item;
  await repo.create(input);
  assert.equal((await read()).outboxEvent, undefined);
  await repo.confirm(input.id, input.riderId, input.quote.id, 'demo-confirm', 'outbox-test');
  const pending = await read();
  assert.equal(pending.status, 'searching');
  const event = pending.outboxEvent;
  assert.equal(event.correlationId, 'outbox-test');
  const schema = JSON.parse(await readFile(new URL('../../../packages/contracts/events/v1.schema.json', import.meta.url), 'utf8'));
  const validation = validatePayload(schema, event);
  assert.ok(validation.valid, JSON.stringify(validation.errors));

  const unreachable = createServer();
  await new Promise((resolve) => unreachable.listen(0, '127.0.0.1', resolve));
  const address = unreachable.address();
  await new Promise((resolve) => unreachable.close(resolve));
  const broken = createLocalSqs(`http://127.0.0.1:${address.port}`);
  assert.deepEqual(await publishPendingRideEvents(client, broken), { published: 0, deferred: 1 });
  assert.equal((await read()).outboxPublishedAt, undefined);
  await repo.confirm(input.id, input.riderId, input.quote.id, 'demo-confirm', 'replayed-trace');
  assert.deepEqual((await read()).outboxEvent, event);

  const restartedClient = createRideRequestDocumentClient();
  t.after(() => restartedClient.destroy());
  const sqs = createLocalSqs(process.env.SQS_ENDPOINT ?? 'http://127.0.0.1:9324');
  assert.deepEqual(await publishPendingRideEvents(restartedClient, sqs), { published: 1, deferred: 0 });
  assert.ok((await read()).outboxPublishedAt);
  assert.deepEqual(await publishPendingRideEvents(restartedClient, sqs), { published: 0, deferred: 0 });
  for (const QueueName of queuesFor(event.type)) {
    const { QueueUrl } = await sqs('GetQueueUrl', { QueueName });
    const { Messages } = await sqs('ReceiveMessage', { QueueUrl, WaitTimeSeconds: 2 });
    assert.equal(Messages.length, 1);
    assert.deepEqual(JSON.parse(Messages[0].Body), event);
    await sqs('DeleteMessage', { QueueUrl, ReceiptHandle: Messages[0].ReceiptHandle });
  }
});
