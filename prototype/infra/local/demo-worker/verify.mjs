import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import process from 'node:process';
import test from 'node:test';
import { URL } from 'node:url';
import { DeleteCommand, GetCommand } from '@aws-sdk/lib-dynamodb';
import { createLocalSqs } from '../elasticmq/routing.mjs';
import { createReceiptClient, receiptTable, receiveRideRequests } from './worker.mjs';

const fixtures = JSON.parse(await readFile(new URL('../../../packages/contracts/events/examples.json', import.meta.url), 'utf8'));

test('demo worker records one receipt for duplicate deliveries across separate client instances', async (t) => {
  const endpoint = process.env.DEMO_WORKER_DYNAMODB_ENDPOINT ??
    `http://127.0.0.1:${process.env.LOCAL_DYNAMODB_PORT ?? '8000'}`;
  const client = createReceiptClient(endpoint);
  const restarted = createReceiptClient(endpoint);
  const sqs = createLocalSqs(process.env.SQS_ENDPOINT ?? 'http://127.0.0.1:9324');
  const event = { ...fixtures.RideRequested, eventId: randomUUID() };
  const Key = { event_id: event.eventId };
  t.after(async () => {
    try { await client.send(new DeleteCommand({ TableName: receiptTable, Key })); }
    finally { client.destroy(); restarted.destroy(); }
  });

  const { QueueUrl } = await sqs('GetQueueUrl', { QueueName: 'demo-worker-events' });
  const deliver = () => sqs('SendMessage', { QueueUrl, MessageBody: JSON.stringify(event) });
  const read = async () => (await client.send(new GetCommand({ TableName: receiptTable, Key, ConsistentRead: true }))).Item;

  await deliver();
  const first = await receiveRideRequests(sqs, client);
  assert.equal(first.accepted.length, 1);
  const receipt = await read();
  assert.deepEqual(receipt, first.accepted[0]);
  assert.equal(receipt.requestId, event.data.requestId);
  assert.equal(receipt.correlationId, event.correlationId);

  await deliver();
  assert.deepEqual(await receiveRideRequests(sqs, restarted), { accepted: [], rejected: 0 });
  assert.deepEqual(await read(), receipt);
  const { Messages } = await sqs('ReceiveMessage', { QueueUrl, WaitTimeSeconds: 1 });
  assert.equal(Messages?.length ?? 0, 0);
});
