import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { DeleteCommand, GetCommand } from '@aws-sdk/lib-dynamodb';
import { createTripDocumentClient, tripTable } from '../dist/infrastructure/dynamodb.js';
import { DynamoDbTripRepository } from '../dist/infrastructure/dynamodb-trip-repository.js';
import { applyRideMatched } from '../scripts/matched-trip-consumer.mjs';
import { publishPendingTripEvents } from '../scripts/trip-event-outbox.mjs';

test('RideMatched trip creation and lifecycle event outbox persist in DynamoDB Local', { timeout: 15000 }, async (t) => {
  const requestId = `ride-${randomUUID()}`;
  const tripId = `trip_${requestId}`;
  const client = createTripDocumentClient();
  const repository = new DynamoDbTripRepository(client);
  t.after(async () => {
    try {
      await client.send(new DeleteCommand({ TableName: tripTable, Key: { trip_id: tripId } }));
    } finally {
      client.destroy();
    }
  });

  const event = {
    version: 1,
    eventId: `match-${randomUUID()}`,
    correlationId: 'ride-match-integration',
    occurredAt: '2026-12-02T12:00:00.000Z',
    type: 'RideMatched',
    source: 'svc-03',
    data: { requestId, riderId: 'rider_001', driverId: 'driver_001' },
  };
  assert.equal(await applyRideMatched(repository, event), 'applied');
  assert.equal(await applyRideMatched(repository, { ...event, eventId: `match-${randomUUID()}` }), 'ignored');
  const created = await repository.findById(tripId);
  assert.equal(created.rideRequestId, requestId);
  assert.equal(created.status, 'en_route_to_pickup');

  const started = await repository.transition(
    tripId,
    created.revision,
    { status: 'in_progress' },
    new Date('2026-12-02T12:05:00.000Z'),
    'ride-match-integration',
  );
  assert.equal(started.status, 'in_progress');

  const completed = await repository.transition(
    tripId,
    started.revision,
    { status: 'completed' },
    new Date('2026-12-02T12:15:00.000Z'),
    'ride-match-integration',
  );
  assert.equal(completed.status, 'completed');

  const { Item } = await client.send(new GetCommand({
    TableName: tripTable,
    Key: { trip_id: tripId },
    ConsistentRead: true,
  }));
  assert.equal(Item.outboxEvent.type, 'TripCompleted');
  assert.equal(Item.outboxEvent.correlationId, 'ride-match-integration');
  assert.equal(Item.outboxEvent.data.tripId, tripId);

  const published = [];
  const sqs = async (operation, input) => {
    if (operation === 'GetQueueUrl') return { QueueUrl: 'subscriber' };
    if (operation === 'SendMessage') {
      published.push(JSON.parse(input.MessageBody));
      return { MessageId: 'published' };
    }
  };
  assert.deepEqual(await publishPendingTripEvents(client, sqs), { published: 1, deferred: 0 });
  assert.equal(published[0].type, 'TripCompleted');
  assert.equal(published[0].correlationId, 'ride-match-integration');
});
