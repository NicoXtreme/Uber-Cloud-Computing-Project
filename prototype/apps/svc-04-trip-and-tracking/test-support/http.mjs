import assert from 'node:assert/strict';
import { once } from 'node:events';
import { loadContract, validatePayload } from '../../../packages/contracts/scripts/openapi.mjs';
import { createTrip, transitionTrip } from '../dist/domain/trip.js';
import { TripRepositoryError } from '../dist/domain/trip-repository.js';

export const tripsPath = '/v1/trips';

const contract = await loadContract('svc-04');
export const pickupConfirmation = contract.paths[`${tripsPath}/{tripId}/pickup-confirmation`].post;
export const completion = contract.paths[`${tripsPath}/{tripId}/complete`].post;
export const cancellation = contract.paths[`${tripsPath}/{tripId}/cancel`].post;
export const destinationChange = contract.paths[`${tripsPath}/{tripId}/destination`].patch;
export const lookup = contract.paths[`${tripsPath}/{tripId}`].get;

export const riderHeaders = Object.freeze({ Authorization: 'Bearer rider-one-test-token' });
export const otherRiderHeaders = Object.freeze({ Authorization: 'Bearer rider-two-test-token' });
export const driverHeaders = Object.freeze({ Authorization: 'Bearer driver-one-test-token' });
export const otherDriverHeaders = Object.freeze({ Authorization: 'Bearer driver-two-test-token' });
export const adminHeaders = Object.freeze({ Authorization: 'Bearer admin-test-token' });

const testPrincipals = new Map([
  ['rider-one-test-token', { subject: 'rider_001', role: 'rider' }],
  ['rider-two-test-token', { subject: 'rider_002', role: 'rider' }],
  ['driver-one-test-token', { subject: 'driver_001', role: 'driver' }],
  ['driver-two-test-token', { subject: 'driver_002', role: 'driver' }],
  ['admin-test-token', { subject: 'admin_001', role: 'admin' }],
]);

export async function verifyTestBearer(token) {
  return testPrincipals.get(token) ?? null;
}

export function createMemoryTripRepository(initial = []) {
  const store = new Map();
  for (const input of initial) {
    const trip = createTrip(input);
    store.set(trip.id, trip);
  }
  return {
    async findById(tripId) {
      return store.get(tripId) ?? null;
    },
    async transition(tripId, expectedRevision, change) {
      const current = store.get(tripId);
      if (!current) throw new TripRepositoryError('not_found', 'The trip does not exist.');
      if (current.revision !== expectedRevision) {
        throw new TripRepositoryError('conflict', 'The trip changed since it was read.');
      }
      const next = transitionTrip(current, change);
      store.set(tripId, next);
      return next;
    },
  };
}

export async function listen(t, app) {
  const server = app.listen(0, '127.0.0.1');
  t.after(() => new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve()))));
  await once(server, 'listening');
  return `http://127.0.0.1:${server.address().port}`;
}

export function requestJson(origin, method, path, { headers = {}, body } = {}) {
  const hasBody = body !== undefined;
  return globalThis.fetch(`${origin}${path}`, {
    method,
    headers: {
      ...(hasBody ? { 'Content-Type': 'application/json' } : {}),
      ...headers,
    },
    ...(hasBody ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}),
    redirect: 'error',
  });
}

export async function assertContractResponse(response, operation, status) {
  assert.equal(response.status, status);
  const contractResponse = operation.responses[status];
  assert.ok(contractResponse, `Expected an OpenAPI response for status ${status}`);
  assert.match(response.headers.get('content-type'), /^application\/json\b/);

  for (const [name, header] of Object.entries(contractResponse.headers ?? {})) {
    const value = response.headers.get(name);
    if (header.required) assert.notEqual(value, null, name);
    if (value !== null) {
      const schema = { ...header.schema };
      delete schema.example;
      const { valid, errors } = validatePayload(schema, value);
      assert.ok(valid, `${name}: ${JSON.stringify(errors)}`);
    }
  }

  const body = await response.json();
  const { valid, errors } = validatePayload(contractResponse.content['application/json'].schema, body);
  assert.ok(valid, JSON.stringify(errors));
  if (status >= 400) {
    assert.equal(body.error.requestId, response.headers.get('X-Request-ID'));
    assert.equal(body.error.correlationId, response.headers.get('X-Correlation-ID'));
  }
  return body;
}
