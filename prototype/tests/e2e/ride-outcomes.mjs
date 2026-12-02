import assert from 'node:assert/strict';
import process from 'node:process';
import test from 'node:test';
import { URL } from 'node:url';
import { loadContract, validatePayload } from '../../packages/contracts/scripts/openapi.mjs';

function required(name) {
  const value = process.env[`D4_E2E_${name}`];
  assert.ok(value, `D4_E2E_${name} is required to verify a real fixture.`);
  return value;
}

function origin(name) {
  const url = new URL(required(name));
  assert.ok(['http:', 'https:'].includes(url.protocol) && url.href === `${url.origin}/`,
    `D4_E2E_${name} must be an HTTP origin without credentials.`);
  return url.origin;
}

async function get({ base, route, token, correlationId, schema }) {
  const response = await globalThis.fetch(new URL(route, base), {
    headers: { Authorization: `Bearer ${token}`, 'X-Correlation-ID': correlationId },
    signal: globalThis.AbortSignal.timeout(5000),
    redirect: 'error',
  });
  assert.equal(response.status, 200, `GET ${new URL(route, base).pathname}`);
  assert.equal(response.headers.get('X-Correlation-ID'), correlationId);
  assert.match(response.headers.get('X-Request-ID') ?? '', /^[A-Za-z0-9._-]{1,64}$/);
  const body = await response.json();
  const validation = validatePayload(schema, body);
  assert.ok(validation.valid, JSON.stringify(validation.errors));
  return body;
}

async function findInPages(request, expected) {
  let cursor;
  const seen = new Set();
  for (let page = 0; page < 20; page++) {
    const route = cursor ? `${request.route}?cursor=${encodeURIComponent(cursor)}` : request.route;
    const result = await get({ ...request, route });
    const found = result.items.find(expected);
    if (found) return found;
    cursor = result.page.nextCursor;
    if (cursor === null) break;
    assert.ok(!seen.has(cursor), 'A continuation cursor repeated.');
    seen.add(cursor);
  }
  assert.fail('The expected record was absent from the scoped history.');
}

const responseSchema = (contract, path) => contract.paths[path].get.responses[200].content['application/json'].schema;

test('completed ride exposes the expected correlated payment, notification and rating', async () => {
  const tripId = required('TRIP_ID');
  const riderId = required('RIDER_ID');
  const driverId = required('DRIVER_ID');
  const correlationId = required('CORRELATION_ID');
  const notificationId = required('NOTIFICATION_ID');
  const ratingId = required('RATING_ID');
  const riderToken = required('RIDER_TOKEN');
  const driverToken = required('DRIVER_TOKEN');
  const tripBase = origin('TRIP_ORIGIN');
  const paymentBase = origin('PAYMENT_ORIGIN');
  const notificationsBase = origin('NOTIFICATIONS_ORIGIN');
  const feedbackBase = origin('FEEDBACK_ORIGIN');
  const [tracking, payment, notifications, feedback] = await Promise.all(
    ['svc-04', 'svc-06', 'svc-08', 'svc-07'].map(loadContract),
  );
  const tripKey = encodeURIComponent(tripId);
  const [trip, charge, notification, rating] = await Promise.all([
    get({ base: tripBase, route: `/v1/trips/${tripKey}`, token: riderToken, correlationId,
      schema: responseSchema(tracking, '/v1/trips/{tripId}') }),
    get({ base: paymentBase, route: `/v1/payments/${tripKey}`, token: riderToken, correlationId,
      schema: responseSchema(payment, '/v1/payments/{tripId}') }),
    findInPages({ base: notificationsBase, route: `/v1/users/${encodeURIComponent(riderId)}/notifications`,
      token: riderToken, correlationId, schema: responseSchema(notifications, '/v1/users/{userId}/notifications') },
    ({ id }) => id === notificationId),
    findInPages({ base: feedbackBase, route: `/v1/users/${encodeURIComponent(driverId)}/ratings`,
      token: driverToken, correlationId, schema: responseSchema(feedback, '/v1/users/{userId}/ratings') },
    ({ id }) => id === ratingId),
  ]);
  assert.deepEqual([trip.id, trip.riderId, trip.driverId, trip.status], [tripId, riderId, driverId, 'completed']);
  assert.deepEqual([charge.tripId, charge.status], [tripId, 'captured']);
  assert.equal(notification.status, 'delivered');
  assert.equal(rating.tripId, tripId);
});
