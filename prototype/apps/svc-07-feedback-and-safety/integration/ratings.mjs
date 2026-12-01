import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { DeleteCommand, GetCommand } from '@aws-sdk/lib-dynamodb';
import { createApp } from '../dist/app.js';
import { createTripRating, ratingStorageId } from '../dist/domain/rating.js';
import { createRatingDocumentClient, ratingTable } from '../dist/infrastructure/dynamodb.js';
import { DynamoDbTripRatingRepository } from '../dist/infrastructure/dynamodb-trip-rating-repository.js';
import {
  assertContractResponse, completedTrip, driverHeaders, listen, ratingPath, requestJson, riderHeaders,
  verifyBearerToken,
} from '../test-support/ratings.mjs';

test('rating records persist in DynamoDB Local and uniqueness is scoped to trip and author', { timeout: 15000 }, async (t) => {
  const tripId = `svc07-${randomUUID()}`;
  const recordId = ratingStorageId(tripId, 'rider_001');
  const client = createRatingDocumentClient();
  const repository = new DynamoDbTripRatingRepository(client);
  t.after(async () => {
    try {
      await client.send(new DeleteCommand({ TableName: ratingTable, Key: { record_id: recordId } }));
      await client.send(new DeleteCommand({
        TableName: ratingTable,
        Key: { record_id: ratingStorageId(tripId, 'driver_001') },
      }));
    } finally {
      client.destroy();
    }
  });

  const trip = completedTrip(tripId);
  const origin = await listen(t, createApp({
    ratings: repository,
    getTrip: async (id) => id === tripId ? trip : null,
    verifyBearerToken,
  }));
  const created = await assertContractResponse(
    await requestJson(origin, `${ratingPath}/${tripId}/ratings`, {
      headers: riderHeaders,
      body: { score: 5, comment: 'Persisted rating' },
    }),
    201,
  );

  const { Item } = await client.send(new GetCommand({
    TableName: ratingTable,
    Key: { record_id: recordId },
    ConsistentRead: true,
  }));
  assert.equal(Item.id, created.id);
  assert.equal(Item.authorId, 'rider_001');
  assert.equal(Item.recipientId, 'driver_001');
  assert.equal(Item.score, 5);

  const secondWriterClient = createRatingDocumentClient();
  t.after(() => secondWriterClient.destroy());
  const secondRepository = new DynamoDbTripRatingRepository(secondWriterClient);
  const duplicate = createTripRating(trip, 'rider_001', 'rider', { score: 3 });
  await assert.rejects(
    secondRepository.create(duplicate),
    (error) => error.code === 'conflict',
  );

  const driverRating = await assertContractResponse(
    await requestJson(origin, `${ratingPath}/${tripId}/ratings`, {
      headers: driverHeaders,
      body: { score: 4 },
    }),
    201,
  );
  assert.equal(driverRating.score, 4);
  const { Item: driverItem } = await secondWriterClient.send(new GetCommand({
    TableName: ratingTable,
    Key: { record_id: ratingStorageId(tripId, 'driver_001') },
    ConsistentRead: true,
  }));
  assert.equal(driverItem.recipientId, 'rider_001');
});
