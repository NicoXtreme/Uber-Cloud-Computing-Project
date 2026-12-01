import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { once } from 'node:events';
import { loadContract, validatePayload } from '../../../packages/contracts/scripts/openapi.mjs';
import { createTrip, transitionTrip } from '../dist/domain/trip.js';
import { TripRepositoryError } from '../dist/domain/trip-repository.js';
import { TripDomainError } from '../dist/domain/trip.js';

export const tripsPath = '/v1/trips';

const contract = await loadContract('svc-04');
export const pickupConfirmation = contract.paths[`${tripsPath}/{tripId}/pickup-confirmation`].post;
export const completion = contract.paths[`${tripsPath}/{tripId}/complete`].post;
export const cancellation = contract.paths[`${tripsPath}/{tripId}/cancel`].post;
export const destinationChange = contract.paths[`${tripsPath}/{tripId}/destination`].patch;
export const lookup = contract.paths[`${tripsPath}/{tripId}`].get;
export const locationRecord = contract.paths[`${tripsPath}/{tripId}/locations`].post;
export const latestLocation = contract.paths[`${tripsPath}/{tripId}/location`].get;
export const routeLookup = contract.paths[`${tripsPath}/{tripId}/route`].get;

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

export function createMemoryTripTelemetryRepository() {
  const store = new Map();
  const clone = (location) => ({ ...location, position: { ...location.position } });
  return {
    async record(tripId, location) {
      const entries = store.get(tripId) ?? [];
      if (entries.some((entry) => entry.recordedAt === location.recordedAt)) {
        throw new TripRepositoryError('conflict', 'A location already exists for this trip timestamp.');
      }
      entries.push(clone(location));
      entries.sort((left, right) => Date.parse(left.recordedAt) - Date.parse(right.recordedAt));
      store.set(tripId, entries);
    },
    async latest(tripId) {
      const latestLocation = store.get(tripId)?.at(-1);
      return latestLocation ? clone(latestLocation) : null;
    },
    async route(tripId, { limit, cursor }) {
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
        throw new TripDomainError('The route limit must be between 1 and 100.');
      }
      const entries = store.get(tripId) ?? [];
      const startAt = cursor === undefined ? 0 : Number(Buffer.from(cursor, 'base64url').toString('utf8'));
      if (!Number.isSafeInteger(startAt) || startAt < 0 || startAt > entries.length) {
        throw new TripDomainError('The route cursor is invalid for this trip.');
      }
      const items = entries.slice(startAt, startAt + limit);
      const next = startAt + items.length;
      return {
        items: items.map(clone),
        nextCursor: next < entries.length ? Buffer.from(String(next)).toString('base64url') : null,
      };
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
