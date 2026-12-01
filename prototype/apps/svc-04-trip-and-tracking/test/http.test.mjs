import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:net';
import test from 'node:test';
import { app, createApp } from '../dist/app.js';
import { createTripDocumentClient } from '../dist/infrastructure/dynamodb.js';
import { DynamoDbTripRepository } from '../dist/infrastructure/dynamodb-trip-repository.js';
import {
  adminHeaders, assertContractResponse, cancellation, completion, createMemoryTripRepository,
  createMemoryTripTelemetryRepository, destinationChange, driverHeaders, latestLocation, listen, locationRecord,
  lookup, otherDriverHeaders, otherRiderHeaders, pickupConfirmation, requestJson, routeLookup, riderHeaders,
  tripsPath, verifyTestBearer,
} from '../test-support/http.mjs';
import { newTrip, updatedDestination } from '../test-support/trip.mjs';
import { simulateTrajectory } from '../dist/domain/route-simulator.js';

const failOnUse = {
  async findById() { assert.fail('Invalid or unauthorized requests must not query storage'); },
  async transition() { assert.fail('Invalid or unauthorized requests must not mutate storage'); },
};

function testApp(overrides = {}) {
  return createApp({
    repository: createMemoryTripRepository([newTrip('trip_001')]),
    telemetryRepository: createMemoryTripTelemetryRepository(),
    verifyBearerToken: verifyTestBearer,
    ...overrides,
  });
}

test('the default app rejects unauthenticated requests across all trip lifecycle endpoints', async (t) => {
  const origin = await listen(t, app);
  const endpoints = [
    ['GET', `${tripsPath}/trip_001`, lookup],
    ['POST', `${tripsPath}/trip_001/pickup-confirmation`, pickupConfirmation],
    ['POST', `${tripsPath}/trip_001/complete`, completion],
    ['POST', `${tripsPath}/trip_001/cancel`, cancellation, {}],
    ['PATCH', `${tripsPath}/trip_001/destination`, destinationChange, { destination: updatedDestination }],
    ['GET', `${tripsPath}/trip_001/location`, latestLocation],
    ['GET', `${tripsPath}/trip_001/route`, routeLookup],
    ['POST', `${tripsPath}/trip_001/locations`, locationRecord, { position: newTrip().pickup, recordedAt: '2026-11-25T14:10:00.000Z' }],
  ];

  for (const [method, path, operation, body] of endpoints) {
    const response = await requestJson(origin, method, path, {
      headers: { Authorization: 'Bearer unverified-token' },
      body,
    });
    await assertContractResponse(response, operation, 401);
    assert.equal(response.headers.get('WWW-Authenticate'), 'Bearer');
  }
});

test('role authorization and participant ownership protect every trip operation', async (t) => {
  const origin = await listen(t, testApp());

  // Wrong roles receive 403 before touching storage
  const noStorageOrigin = await listen(t, testApp({ repository: failOnUse }));
  await assertContractResponse(
    await requestJson(noStorageOrigin, 'POST', `${tripsPath}/trip_001/pickup-confirmation`, { headers: riderHeaders }),
    pickupConfirmation,
    403,
  );
  await assertContractResponse(
    await requestJson(noStorageOrigin, 'POST', `${tripsPath}/trip_001/complete`, { headers: riderHeaders }),
    completion,
    403,
  );
  await assertContractResponse(
    await requestJson(noStorageOrigin, 'PATCH', `${tripsPath}/trip_001/destination`, {
      headers: driverHeaders,
      body: { destination: updatedDestination },
    }),
    destinationChange,
    403,
  );
  await assertContractResponse(
    await requestJson(noStorageOrigin, 'GET', `${tripsPath}/trip_001`, { headers: adminHeaders }),
    lookup,
    403,
  );
  await assertContractResponse(
    await requestJson(noStorageOrigin, 'POST', `${tripsPath}/trip_001/cancel`, { headers: adminHeaders, body: {} }),
    cancellation,
    403,
  );

  // Valid roles belonging to other users or missing trips receive 404
  await assertContractResponse(
    await requestJson(origin, 'GET', `${tripsPath}/trip_001`, { headers: otherRiderHeaders }),
    lookup,
    404,
  );
  await assertContractResponse(
    await requestJson(origin, 'GET', `${tripsPath}/trip_001`, { headers: otherDriverHeaders }),
    lookup,
    404,
  );
  await assertContractResponse(
    await requestJson(origin, 'POST', `${tripsPath}/trip_001/pickup-confirmation`, { headers: otherDriverHeaders }),
    pickupConfirmation,
    404,
  );
  await assertContractResponse(
    await requestJson(origin, 'PATCH', `${tripsPath}/trip_001/destination`, {
      headers: otherRiderHeaders,
      body: { destination: updatedDestination },
    }),
    destinationChange,
    404,
  );
  await assertContractResponse(
    await requestJson(origin, 'POST', `${tripsPath}/trip_missing/cancel`, { headers: riderHeaders, body: {} }),
    cancellation,
    404,
  );
});

test('malformed inputs, bad tripIds and invalid correlation headers return contract errors before storage', async (t) => {
  const origin = await listen(t, testApp({ repository: failOnUse }));

  for (const badId of ['bad.id', '%ZZ']) {
    await assertContractResponse(
      await requestJson(origin, 'GET', `${tripsPath}/${badId}`, { headers: riderHeaders }),
      lookup,
      400,
    );
  }

  const badTrace = await requestJson(origin, 'GET', `${tripsPath}/trip_001`, {
    headers: { ...riderHeaders, 'X-Correlation-ID': 'bad/trace', 'X-Request-ID': 'spoofed' },
  });
  const traceError = await assertContractResponse(badTrace, lookup, 400);
  assert.notEqual(traceError.error.requestId, 'spoofed');
  assert.notEqual(traceError.error.correlationId, 'bad/trace');

  // Malformed JSON and non-JSON content types
  await assertContractResponse(
    await requestJson(origin, 'POST', `${tripsPath}/trip_001/cancel`, {
      headers: riderHeaders,
      body: '{"reason":',
    }),
    cancellation,
    400,
  );
  await assertContractResponse(
    await requestJson(origin, 'PATCH', `${tripsPath}/trip_001/destination`, {
      headers: { ...riderHeaders, 'Content-Type': 'text/plain' },
      body: JSON.stringify({ destination: updatedDestination }),
    }),
    destinationChange,
    400,
  );

  // 422 validation failures
  for (const invalidBody of [
    {},
    { destination: { latitude: 91, longitude: 0 } },
    { destination: updatedDestination, extra: true },
    [],
  ]) {
    await assertContractResponse(
      await requestJson(origin, 'PATCH', `${tripsPath}/trip_001/destination`, {
        headers: riderHeaders,
        body: invalidBody,
      }),
      destinationChange,
      422,
    );
  }

  for (const invalidCancel of [{ reason: '' }, { reason: 'x'.repeat(1001) }, { reason: null }, { unexpected: 1 }]) {
    await assertContractResponse(
      await requestJson(origin, 'POST', `${tripsPath}/trip_001/cancel`, {
        headers: driverHeaders,
        body: invalidCancel,
      }),
      cancellation,
      422,
    );
  }
});

test('a trip completes the full lifecycle and rejects incompatible transitions with 409 conflict', async (t) => {
  const origin = await listen(t, testApp());
  const correlationId = 'trip-flow-001';

  // Cannot complete before pickup
  await assertContractResponse(
    await requestJson(origin, 'POST', `${tripsPath}/trip_001/complete`, { headers: driverHeaders }),
    completion,
    409,
  );

  // Driver confirms pickup -> in_progress
  const startedRes = await requestJson(origin, 'POST', `${tripsPath}/trip_001/pickup-confirmation`, {
    headers: { ...driverHeaders, 'X-Correlation-ID': correlationId },
  });
  const started = await assertContractResponse(startedRes, pickupConfirmation, 200);
  assert.equal(startedRes.headers.get('X-Correlation-ID'), correlationId);
  assert.equal(started.status, 'in_progress');

  // Re-confirming pickup is incompatible -> 409
  await assertContractResponse(
    await requestJson(origin, 'POST', `${tripsPath}/trip_001/pickup-confirmation`, { headers: driverHeaders }),
    pickupConfirmation,
    409,
  );

  // Rider updates destination while in_progress -> 200
  const rerouted = await assertContractResponse(
    await requestJson(origin, 'PATCH', `${tripsPath}/trip_001/destination`, {
      headers: riderHeaders,
      body: { destination: updatedDestination },
    }),
    destinationChange,
    200,
  );
  assert.deepEqual(rerouted.destination, updatedDestination);
  assert.equal(rerouted.status, 'in_progress');

  // Driver completes trip -> completed
  const completed = await assertContractResponse(
    await requestJson(origin, 'POST', `${tripsPath}/trip_001/complete`, { headers: driverHeaders }),
    completion,
    200,
  );
  assert.equal(completed.status, 'completed');

  // Rider and driver both read final state, and further mutations return 409
  const fetched = await assertContractResponse(
    await requestJson(origin, 'GET', `${tripsPath}/trip_001`, { headers: riderHeaders }),
    lookup,
    200,
  );
  assert.deepEqual(fetched, completed);

  await assertContractResponse(
    await requestJson(origin, 'POST', `${tripsPath}/trip_001/cancel`, {
      headers: riderHeaders,
      body: { reason: 'Too late' },
    }),
    cancellation,
    409,
  );
  await assertContractResponse(
    await requestJson(origin, 'PATCH', `${tripsPath}/trip_001/destination`, {
      headers: riderHeaders,
      body: { destination: newTrip().destination },
    }),
    destinationChange,
    409,
  );
});

test('cancellation finishes the trip and rejects subsequent completion', async (t) => {
  const origin = await listen(t, testApp());
  const cancelled = await assertContractResponse(
    await requestJson(origin, 'POST', `${tripsPath}/trip_001/cancel`, {
      headers: driverHeaders,
      body: { reason: 'Rider no-show' },
    }),
    cancellation,
    200,
  );
  assert.equal(cancelled.status, 'cancelled');

  await assertContractResponse(
    await requestJson(origin, 'POST', `${tripsPath}/trip_001/pickup-confirmation`, { headers: driverHeaders }),
    pickupConfirmation,
    409,
  );
});

test('DynamoDB transport failures map to contract error codes for each trip operation', async (t) => {
  const unavailable = createServer((socket) => socket.destroy());
  unavailable.listen(0, '127.0.0.1');
  t.after(() => new Promise((resolve) => unavailable.close(resolve)));
  await once(unavailable, 'listening');

  const client = createTripDocumentClient(`http://127.0.0.1:${unavailable.address().port}`);
  t.after(() => client.destroy());
  const origin = await listen(t, createApp({
    repository: new DynamoDbTripRepository(client),
    telemetryRepository: createMemoryTripTelemetryRepository(),
    verifyBearerToken: verifyTestBearer,
  }));

  await assertContractResponse(
    await requestJson(origin, 'GET', `${tripsPath}/trip_001`, { headers: riderHeaders }),
    lookup,
    500,
  );
  await assertContractResponse(
    await requestJson(origin, 'POST', `${tripsPath}/trip_001/complete`, { headers: driverHeaders }),
    completion,
    503,
  );
});

test('location telemetry rejects invalid records and serves a reproducible route in timestamp order', async (t) => {
  const origin = await listen(t, testApp());
  const trip = newTrip();
  const simulated = simulateTrajectory(
    trip.pickup,
    trip.destination,
    '2026-11-25T14:10:00.000Z',
    5,
    10_000,
  );

  for (const invalidBody of [
    { position: { latitude: 91, longitude: 0 }, recordedAt: simulated[0].recordedAt },
    { position: trip.pickup, recordedAt: '2026-02-30T14:10:00.000Z' },
    { position: trip.pickup, recordedAt: simulated[0].recordedAt, extra: true },
  ]) {
    const response = await requestJson(origin, 'POST', `${tripsPath}/trip_001/locations`, {
      headers: driverHeaders,
      body: invalidBody,
    });
    const body = await response.json();
    assert.equal(response.status, 422);
    assert.equal(body.error.code, 'VALIDATION_FAILED');
  }

  for (const point of [...simulated].reverse()) {
    const response = await requestJson(origin, 'POST', `${tripsPath}/trip_001/locations`, {
      headers: driverHeaders,
      body: point,
    });
    assert.equal(response.status, 204);
    assert.ok(response.headers.get('X-Request-ID'));
    assert.ok(response.headers.get('X-Correlation-ID'));
    assert.equal(await response.text(), '');
  }

  const firstPage = await assertContractResponse(
    await requestJson(origin, 'GET', `${tripsPath}/trip_001/route?limit=3`, { headers: riderHeaders }),
    routeLookup,
    200,
  );
  assert.deepEqual(firstPage.items, simulated.slice(0, 3));
  assert.ok(firstPage.page.nextCursor);

  const secondPage = await assertContractResponse(
    await requestJson(origin, 'GET', `${tripsPath}/trip_001/route?limit=3&cursor=${firstPage.page.nextCursor}`, {
      headers: riderHeaders,
    }),
    routeLookup,
    200,
  );
  assert.deepEqual([...firstPage.items, ...secondPage.items], simulated);

  const duplicate = await requestJson(origin, 'POST', `${tripsPath}/trip_001/locations`, {
    headers: driverHeaders,
    body: simulated[0],
  });
  assert.equal(duplicate.status, 409);

  const latest = await assertContractResponse(
    await requestJson(origin, 'GET', `${tripsPath}/trip_001/location`, { headers: riderHeaders }),
    latestLocation,
    200,
  );
  assert.deepEqual(latest, simulated.at(-1));
});

test('route query parameters and cursors reject malformed values', async (t) => {
  const origin = await listen(t, testApp());
  for (const path of [
    `${tripsPath}/trip_001/route?limit=0`,
    `${tripsPath}/trip_001/route?limit=101`,
    `${tripsPath}/trip_001/route?limit=nope`,
    `${tripsPath}/trip_001/route?cursor=not+base64`,
  ]) {
    const response = await requestJson(origin, 'GET', path, { headers: riderHeaders });
    assert.equal(response.status, 400);
    assert.equal((await response.json()).error.code, 'BAD_REQUEST');
  }
});
