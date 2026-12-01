import assert from 'node:assert/strict';
import { once } from 'node:events';
import { loadContract, validatePayload } from '../../../packages/contracts/scripts/openapi.mjs';
import { TripRatingRepositoryError } from '../dist/domain/rating-repository.js';

export const ratingPath = '/v1/trips';
export const submitRating = (await loadContract('svc-07')).paths[`${ratingPath}/{tripId}/ratings`].post;

const principals = new Map([
  ['rider-token', { subject: 'rider_001', role: 'rider' }],
  ['driver-token', { subject: 'driver_001', role: 'driver' }],
  ['other-rider-token', { subject: 'rider_002', role: 'rider' }],
  ['admin-token', { subject: 'admin_001', role: 'admin' }],
]);

export const verifyBearerToken = async (token) => principals.get(token) ?? null;
export const riderHeaders = Object.freeze({ Authorization: 'Bearer rider-token' });
export const driverHeaders = Object.freeze({ Authorization: 'Bearer driver-token' });
export const otherRiderHeaders = Object.freeze({ Authorization: 'Bearer other-rider-token' });
export const adminHeaders = Object.freeze({ Authorization: 'Bearer admin-token' });

export const completedTrip = (tripId = 'trip_001') => ({
  tripId,
  riderId: 'rider_001',
  driverId: 'driver_001',
  status: 'completed',
});

export function createMemoryTripRatingRepository() {
  const ratings = new Map();
  return {
    async create(rating) {
      const key = `${rating.tripId}:${rating.authorId}`;
      if (ratings.has(key)) {
        throw new TripRatingRepositoryError('conflict', 'This participant already rated the trip.');
      }
      ratings.set(key, rating);
      return rating;
    },
    get(tripId, authorId) {
      return ratings.get(`${tripId}:${authorId}`) ?? null;
    },
  };
}

export async function listen(t, app) {
  const server = app.listen(0, '127.0.0.1');
  t.after(() => new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve()))));
  await once(server, 'listening');
  return `http://127.0.0.1:${server.address().port}`;
}

export function requestJson(origin, path, { headers = {}, body } = {}) {
  return globalThis.fetch(`${origin}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
    redirect: 'error',
  });
}

export async function assertContractResponse(response, status) {
  assert.equal(response.status, status);
  const contractResponse = submitRating.responses[status];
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
  const schema = contractResponse.content['application/json'].schema;
  const { valid, errors } = validatePayload(schema, body);
  assert.ok(valid, JSON.stringify(errors));
  if (status >= 400) {
    assert.equal(body.error.requestId, response.headers.get('X-Request-ID'));
    assert.equal(body.error.correlationId, response.headers.get('X-Correlation-ID'));
  }
  return body;
}
