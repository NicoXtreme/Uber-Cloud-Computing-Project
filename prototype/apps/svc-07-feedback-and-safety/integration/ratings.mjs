import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { DeleteCommand, GetCommand } from '@aws-sdk/lib-dynamodb';
import { createApp } from '../dist/app.js';
import { createTripRating, ratingStorageId } from '../dist/domain/rating.js';
import { createRatingDocumentClient, ratingTable } from '../dist/infrastructure/dynamodb.js';
import { DynamoDbTripRatingRepository } from '../dist/infrastructure/dynamodb-trip-rating-repository.js';
import {
  assertContractResponse, completedTrip, driverHeaders, listen, ratingHistory, ratingPath, ratingSummary,
  requestGet, requestJson, riderHeaders, verifyBearerToken,
} from '../test-support/ratings.mjs';

test('rating records persist in DynamoDB Local and uniqueness is scoped to trip and author', { timeout: 15000 }, async (t) => {
  const tripId = `svc07-${randomUUID()}`;
  const secondTripId = `${tripId}-second`;
  const recordId = ratingStorageId(tripId, 'rider_001');
  const secondRecordId = ratingStorageId(secondTripId, 'rider_001');
  const client = createRatingDocumentClient();
  const repository = new DynamoDbTripRatingRepository(client);
  t.after(async () => {
    try {
      await client.send(new DeleteCommand({ TableName: ratingTable, Key: { record_id: recordId } }));
      await client.send(new DeleteCommand({ TableName: ratingTable, Key: { record_id: secondRecordId } }));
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

  await repository.create(createTripRating(
    completedTrip(secondTripId),
    'rider_001',
    'rider',
    { score: 3, comment: 'Earlier rating' },
    new Date(Date.now() - 60_000),
  ));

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

  const summary = await assertContractResponse(
    await requestGet(origin, '/v1/users/driver_001/rating-summary', { headers: riderHeaders }),
    200,
    ratingSummary,
  );
  assert.deepEqual(summary, { userId: 'driver_001', average: 4, count: 2 });

  const firstHistoryPage = await assertContractResponse(
    await requestGet(origin, '/v1/users/driver_001/ratings?limit=1', { headers: driverHeaders }),
    200,
    ratingHistory,
  );
  assert.equal(firstHistoryPage.items[0].score, 5);
  assert.ok(firstHistoryPage.page.nextCursor);
  const secondHistoryPage = await assertContractResponse(
    await requestGet(
      origin,
      `/v1/users/driver_001/ratings?limit=1&cursor=${firstHistoryPage.page.nextCursor}`,
      { headers: driverHeaders },
    ),
    200,
    ratingHistory,
  );
  assert.equal(secondHistoryPage.items[0].score, 3);
  assert.equal(secondHistoryPage.page.nextCursor, null);

  const emptySummary = await assertContractResponse(
    await requestGet(origin, '/v1/users/rider_002/rating-summary', { headers: riderHeaders }),
    200,
    ratingSummary,
  );
  assert.deepEqual(emptySummary, { userId: 'rider_002', average: null, count: 0 });
});
