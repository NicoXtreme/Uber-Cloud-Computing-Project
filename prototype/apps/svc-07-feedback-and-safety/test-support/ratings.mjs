import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { once } from 'node:events';
import { loadContract, validatePayload } from '../../../packages/contracts/scripts/openapi.mjs';
import { TripRatingRepositoryError } from '../dist/domain/rating-repository.js';

export const ratingPath = '/v1/trips';
const contract = await loadContract('svc-07');
export const submitRating = contract.paths[`${ratingPath}/{tripId}/ratings`].post;
export const ratingHistory = contract.paths['/v1/users/{userId}/ratings'].get;
export const ratingSummary = contract.paths['/v1/users/{userId}/rating-summary'].get;
export const reportIncident = contract.paths['/v1/incidents'].post;
export const getIncident = contract.paths['/v1/incidents/{id}'].get;
export const updateIncident = contract.paths['/v1/agent/incidents/{id}'].patch;
export const openSupportTicket = contract.paths['/v1/support-tickets'].post;
export const getSupportTicket = contract.paths['/v1/support-tickets/{id}'].get;
export const updateSupportTicket = contract.paths['/v1/agent/support-tickets/{id}'].patch;

const principals = new Map([
  ['rider-token', { subject: 'rider_001', role: 'rider' }],
  ['driver-token', { subject: 'driver_001', role: 'driver' }],
  ['other-rider-token', { subject: 'rider_002', role: 'rider' }],
  ['admin-token', { subject: 'admin_001', role: 'admin' }],
  ['agent-token', { subject: 'agent_001', role: 'agent' }],
]);

export const verifyBearerToken = async (token) => principals.get(token) ?? null;
export const riderHeaders = Object.freeze({ Authorization: 'Bearer rider-token' });
export const driverHeaders = Object.freeze({ Authorization: 'Bearer driver-token' });
export const otherRiderHeaders = Object.freeze({ Authorization: 'Bearer other-rider-token' });
export const adminHeaders = Object.freeze({ Authorization: 'Bearer admin-token' });
export const agentHeaders = Object.freeze({ Authorization: 'Bearer agent-token' });

export const completedTrip = (tripId = 'trip_001') => ({
  tripId,
  riderId: 'rider_001',
  driverId: 'driver_001',
  status: 'completed',
});

export function createMemoryTripRatingRepository() {
  const ratings = new Map();
  const allRatings = [];
  return {
    async create(rating) {
      const key = `${rating.tripId}:${rating.authorId}`;
      if (ratings.has(key)) {
        throw new TripRatingRepositoryError('conflict', 'This participant already rated the trip.');
      }
      ratings.set(key, rating);
      allRatings.push(rating);
      return rating;
    },
    get(tripId, authorId) {
      return ratings.get(`${tripId}:${authorId}`) ?? null;
    },
    async listByRecipient(userId, { limit, cursor }) {
      const start = cursor === undefined
        ? 0
        : JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')).offset;
      const entries = allRatings
        .filter((rating) => rating.recipientId === userId)
        .sort((left, right) => right.createdAt.localeCompare(left.createdAt) || right.id.localeCompare(left.id));
      const page = entries.slice(start, start + limit);
      const next = start + page.length;
      return {
        items: page.map(({ id, tripId, score, comment, createdAt }) => ({
          id, tripId, score, ...(comment === undefined ? {} : { comment }), createdAt,
        })),
        nextCursor: next < entries.length ? Buffer.from(JSON.stringify({ offset: next })).toString('base64url') : null,
      };
    },
    async summaryByRecipient(userId) {
      const values = allRatings.filter((rating) => rating.recipientId === userId);
      return {
        userId,
        average: values.length === 0 ? null : values.reduce((sum, rating) => sum + rating.score, 0) / values.length,
        count: values.length,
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

export function requestJson(origin, path, { headers = {}, body } = {}) {
  return globalThis.fetch(`${origin}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
    redirect: 'error',
  });
}

export function requestGet(origin, path, { headers = {} } = {}) {
  return globalThis.fetch(`${origin}${path}`, { method: 'GET', headers, redirect: 'error' });
}

export async function assertContractResponse(response, status, operation = submitRating) {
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
  const schema = contractResponse.content['application/json'].schema;
  const { valid, errors } = validatePayload(schema, body);
  assert.ok(valid, JSON.stringify(errors));
  if (status >= 400) {
    assert.equal(body.error.requestId, response.headers.get('X-Request-ID'));
    assert.equal(body.error.correlationId, response.headers.get('X-Correlation-ID'));
  }
  return body;
}
