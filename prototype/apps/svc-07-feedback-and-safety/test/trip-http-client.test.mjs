import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import test from 'node:test';
import { createTripLookup, TripLookupError } from '../dist/infrastructure/trip-http-client.js';

async function serve(t, handler) {
  const server = createServer(handler);
  server.listen(0, '127.0.0.1');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  await once(server, 'listening');
  return `http://127.0.0.1:${server.address().port}`;
}

test('trip lookup forwards caller credentials and validates SVC-04 trip data', async (t) => {
  const origin = await serve(t, (request, response) => {
    assert.equal(request.url, '/v1/trips/trip_001');
    assert.equal(request.headers.authorization, 'Bearer verified-user-token');
    response.writeHead(200, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify({
      id: 'trip_001',
      riderId: 'rider_001',
      driverId: 'driver_001',
      status: 'completed',
    }));
  });
  const trip = await createTripLookup({ baseUrl: origin })('trip_001', 'verified-user-token');
  assert.deepEqual(trip, {
    tripId: 'trip_001',
    riderId: 'rider_001',
    driverId: 'driver_001',
    status: 'completed',
  });
});

test('trip lookup treats inaccessible trips as missing and upstream failures as unavailable', async (t) => {
  const missingOrigin = await serve(t, (_request, response) => response.writeHead(404).end());
  assert.equal(await createTripLookup({ baseUrl: missingOrigin })('trip_001', 'token'), null);

  const failureOrigin = await serve(t, (_request, response) => response.writeHead(503).end());
  await assert.rejects(
    createTripLookup({ baseUrl: failureOrigin })('trip_001', 'token'),
    (error) => error instanceof TripLookupError && error.code === 'unavailable',
  );
});

test('trip lookup rejects non-local HTTP origins and invalid service responses', async (t) => {
  assert.throws(() => createTripLookup({ baseUrl: 'http://example.com' }), /SVC_04_BASE_URL/);
  const origin = await serve(t, (_request, response) => {
    response.writeHead(200, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify({ id: 'trip_other', riderId: 'rider_001', driverId: 'driver_001', status: 'completed' }));
  });
  await assert.rejects(
    createTripLookup({ baseUrl: origin })('trip_001', 'token'),
    (error) => error instanceof TripLookupError && error.code === 'invalid_response',
  );
});
