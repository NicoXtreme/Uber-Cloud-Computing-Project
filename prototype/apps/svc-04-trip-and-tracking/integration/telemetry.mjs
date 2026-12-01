import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { DeleteCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { createApp } from '../dist/app.js';
import { simulateTrajectory } from '../dist/domain/route-simulator.js';
import { createTripDocumentClient, tripTelemetryTable } from '../dist/infrastructure/dynamodb.js';
import { DynamoDbTripRepository } from '../dist/infrastructure/dynamodb-trip-repository.js';
import { DynamoDbTripTelemetryRepository } from '../dist/infrastructure/dynamodb-trip-telemetry-repository.js';
import {
  assertContractResponse, driverHeaders, latestLocation, listen, locationRecord, requestJson,
  riderHeaders, routeLookup, tripsPath, verifyTestBearer,
} from '../test-support/http.mjs';
import { creationTime, newTrip } from '../test-support/trip.mjs';

test('simulated telemetry persists in DynamoDB Local and route pages remain chronological', { timeout: 15000 }, async (t) => {
  const tripId = `svc04-route-${randomUUID()}`;
  const client = createTripDocumentClient();
  const trips = new DynamoDbTripRepository(client);
  const telemetry = new DynamoDbTripTelemetryRepository(client);
  t.after(async () => {
    try {
      const { Items = [] } = await client.send(new QueryCommand({
        TableName: tripTelemetryTable,
        KeyConditionExpression: 'trip_id = :trip',
        ExpressionAttributeValues: { ':trip': tripId },
      }));
      for (const item of Items) {
        await client.send(new DeleteCommand({
          TableName: tripTelemetryTable,
          Key: { trip_id: tripId, timestamp: item.timestamp },
        }));
      }
      await client.send(new DeleteCommand({ TableName: 'svc-04-trips', Key: { trip_id: tripId } }));
    } finally {
      client.destroy();
    }
  });

  const trip = await trips.create(newTrip(tripId), new Date(creationTime));
  const trajectory = simulateTrajectory(
    trip.pickup,
    trip.destination,
    '2026-11-25T14:10:00.000Z',
    5,
    10_000,
  );
  const origin = await listen(t, createApp({
    repository: trips,
    telemetryRepository: telemetry,
    verifyBearerToken: verifyTestBearer,
  }));

  for (const point of [...trajectory].reverse()) {
    const response = await requestJson(origin, 'POST', `${tripsPath}/${tripId}/locations`, {
      headers: driverHeaders,
      body: point,
    });
    assert.equal(response.status, 204);
    assert.ok(response.headers.get('X-Request-ID'));
    assert.ok(response.headers.get('X-Correlation-ID'));
  }

  const secondClient = createTripDocumentClient();
  t.after(() => secondClient.destroy());
  const secondOrigin = await listen(t, createApp({
    repository: new DynamoDbTripRepository(secondClient),
    telemetryRepository: new DynamoDbTripTelemetryRepository(secondClient),
    verifyBearerToken: verifyTestBearer,
  }));

  const route = await assertContractResponse(
    await requestJson(secondOrigin, 'GET', `${tripsPath}/${tripId}/route?limit=3`, { headers: riderHeaders }),
    routeLookup,
    200,
  );
  assert.deepEqual(route.items, trajectory.slice(0, 3));
  assert.ok(route.page.nextCursor);

  const remaining = await assertContractResponse(
    await requestJson(
      secondOrigin,
      'GET',
      `${tripsPath}/${tripId}/route?limit=3&cursor=${route.page.nextCursor}`,
      { headers: riderHeaders },
    ),
    routeLookup,
    200,
  );
  assert.deepEqual([...route.items, ...remaining.items], trajectory);

  const latest = await assertContractResponse(
    await requestJson(secondOrigin, 'GET', `${tripsPath}/${tripId}/location`, { headers: riderHeaders }),
    latestLocation,
    200,
  );
  assert.deepEqual(latest, trajectory.at(-1));

  const invalid = await assertContractResponse(
    await requestJson(origin, 'POST', `${tripsPath}/${tripId}/locations`, {
      headers: driverHeaders,
      body: { position: { latitude: 91, longitude: 0 }, recordedAt: trajectory[0].recordedAt },
    }),
    locationRecord,
    422,
  );
  assert.equal(invalid.error.code, 'VALIDATION_FAILED');
});
