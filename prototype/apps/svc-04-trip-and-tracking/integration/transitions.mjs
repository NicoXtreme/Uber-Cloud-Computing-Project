import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { DeleteCommand, GetCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { createApp } from '../dist/app.js';
import { createTripDocumentClient, tripTable } from '../dist/infrastructure/dynamodb.js';
import { DynamoDbTripRepository } from '../dist/infrastructure/dynamodb-trip-repository.js';
import { DynamoDbTripTelemetryRepository } from '../dist/infrastructure/dynamodb-trip-telemetry-repository.js';
import {
  assertContractResponse, cancellation, completion, destinationChange, driverHeaders, listen,
  lookup, pickupConfirmation, requestJson, riderHeaders, tripsPath, verifyTestBearer,
} from '../test-support/http.mjs';
import { newTrip, updatedDestination } from '../test-support/trip.mjs';

async function setup(t) {
  const client = createTripDocumentClient();
  const repository = new DynamoDbTripRepository(client);
  const id = `trip-${randomUUID()}`;
  t.after(async () => {
    try {
      await client.send(new DeleteCommand({ TableName: tripTable, Key: { trip_id: id } }));
    } finally {
      client.destroy();
    }
  });
  await repository.create(newTrip(id));
  return { id, client, repository };
}

function serve(t, repository, client) {
  return listen(t, createApp({
    repository,
    telemetryRepository: new DynamoDbTripTelemetryRepository(client),
    verifyBearerToken: verifyTestBearer,
  }));
}

test('HTTP trip lifecycle persists transitions across service instances in DynamoDB Local', { timeout: 15000 }, async (t) => {
  const { id, client, repository } = await setup(t);
  const firstOrigin = await serve(t, repository, client);
  const basePath = `${tripsPath}/${id}`;

  const started = await assertContractResponse(
    await requestJson(firstOrigin, 'POST', `${basePath}/pickup-confirmation`, {
      headers: { ...driverHeaders, 'X-Correlation-ID': 'http-trip-flow' },
    }),
    pickupConfirmation,
    200,
  );
  assert.equal(started.status, 'in_progress');

  const rerouted = await assertContractResponse(
    await requestJson(firstOrigin, 'PATCH', `${basePath}/destination`, {
      headers: riderHeaders,
      body: { destination: updatedDestination },
    }),
    destinationChange,
    200,
  );
  assert.deepEqual(rerouted.destination, updatedDestination);

  const secondClient = createTripDocumentClient();
  t.after(() => secondClient.destroy());
  const secondOrigin = await serve(t, new DynamoDbTripRepository(secondClient), secondClient);

  const completed = await assertContractResponse(
    await requestJson(secondOrigin, 'POST', `${basePath}/complete`, { headers: driverHeaders }),
    completion,
    200,
  );
  assert.equal(completed.status, 'completed');

  const fetched = await assertContractResponse(
    await requestJson(secondOrigin, 'GET', basePath, { headers: riderHeaders }),
    lookup,
    200,
  );
  assert.deepEqual(fetched, completed);

  const conflictCancel = await assertContractResponse(
    await requestJson(secondOrigin, 'POST', `${basePath}/cancel`, {
      headers: riderHeaders,
      body: { reason: 'Too late' },
    }),
    cancellation,
    409,
  );
  assert.equal(conflictCancel.error.code, 'CONFLICT');

  const { Item } = await client.send(new GetCommand({
    TableName: tripTable,
    Key: { trip_id: id },
    ConsistentRead: true,
  }));
  assert.equal(Item.revision, 3);
  assert.equal(Item.status, 'completed');
});

function gateUpdates(client) {
  const gate = Promise.withResolvers();
  let arrived = 0;
  return {
    async send(command) {
      if (command instanceof UpdateCommand) {
        arrived += 1;
        if (arrived === 2) gate.resolve();
        await gate.promise;
      }
      return client.send(command);
    },
  };
}

test('simultaneous HTTP pickup confirmation and cancellation commit only one state', { timeout: 15000 }, async (t) => {
  const { id, client, repository } = await setup(t);
  const origin = await serve(t, new DynamoDbTripRepository(gateUpdates(client)), client);
  const basePath = `${tripsPath}/${id}`;

  const [pickupRes, cancelRes] = await Promise.all([
    requestJson(origin, 'POST', `${basePath}/pickup-confirmation`, { headers: driverHeaders }),
    requestJson(origin, 'POST', `${basePath}/cancel`, { headers: riderHeaders, body: { reason: 'Plans changed' } }),
  ]);

  assert.deepEqual([pickupRes.status, cancelRes.status].sort(), [200, 409]);
  const pickupBody = await assertContractResponse(pickupRes, pickupConfirmation, pickupRes.status);
  const cancelBody = await assertContractResponse(cancelRes, cancellation, cancelRes.status);

  const persisted = await repository.findById(id);
  assert.equal(persisted.revision, 1);
  assert.equal(persisted.status, pickupRes.status === 200 ? pickupBody.status : cancelBody.status);
});
