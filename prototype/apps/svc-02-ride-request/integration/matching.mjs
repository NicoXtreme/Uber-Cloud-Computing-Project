import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import process from 'node:process';
import test from 'node:test';
import { DeleteCommand } from '@aws-sdk/lib-dynamodb';
import { createLocalSqs } from '../../../infra/local/elasticmq/routing.mjs';
import { createRideRequestDocumentClient } from '../dist/infrastructure/dynamodb.js';
import { DynamoDbRideRequestRepository, rideRequestTable } from '../dist/infrastructure/dynamodb-ride-request-repository.js';
import { pollMatchingOutcomes } from '../scripts/matching-consumer.mjs';
import { newRideRequest } from '../test-support/ride-request.mjs';

test('an ElasticMQ matching outcome changes the DynamoDB ride once', async (t) => {
  const client = createRideRequestDocumentClient();
  const repository = new DynamoDbRideRequestRepository(client);
  const input = newRideRequest(randomUUID());
  input.quote = { ...input.quote, expiresAt: new Date(Date.now() + 60000).toISOString() };
  t.after(async () => {
    try {
      await client.send(new DeleteCommand({ TableName: rideRequestTable, Key: { request_id: input.id } }));
    } finally { client.destroy(); }
  });
  await repository.create(input);
  await repository.confirm(input.id, input.riderId, input.quote.id, 'match-confirm', 'match-integration');
  const sqs = createLocalSqs(process.env.SQS_ENDPOINT ?? 'http://127.0.0.1:9324');
  const { QueueUrl } = await sqs('GetQueueUrl', { QueueName: 'svc-02-events' });
  const event = {
    version: 1, eventId: randomUUID(), type: 'RideMatched', source: 'svc-03',
    occurredAt: new Date().toISOString(), correlationId: 'match-integration',
    data: { requestId: input.id, riderId: input.riderId, driverId: 'driver-1' },
  };
  for (let count = 0; count < 2; count++) {
    await sqs('SendMessage', { QueueUrl, MessageBody: JSON.stringify(event) });
    await pollMatchingOutcomes(sqs, repository);
  }
  const ride = await repository.findById(input.id);
  assert.equal(ride.status, 'matched');
  assert.equal(ride.revision, 2);
  const { Messages = [] } = await sqs('ReceiveMessage', { QueueUrl, WaitTimeSeconds: 1 });
  assert.equal(Messages.length, 0);
});
