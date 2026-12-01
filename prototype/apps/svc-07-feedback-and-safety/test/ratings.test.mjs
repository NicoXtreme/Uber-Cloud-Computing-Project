import assert from 'node:assert/strict';
import test from 'node:test';
import { createApp } from '../dist/app.js';
import { createTripRating, RatingDomainError, validateRatingInput } from '../dist/domain/rating.js';
import {
  adminHeaders, assertContractResponse, completedTrip, createMemoryTripRatingRepository,
  driverHeaders, listen, otherRiderHeaders, ratingHistory, ratingPath, ratingSummary, requestGet,
  requestJson, riderHeaders, verifyBearerToken,
} from '../test-support/ratings.mjs';

function createTestApp({ trip = completedTrip(), ratings = createMemoryTripRatingRepository() } = {}) {
  return {
    app: createApp({
      ratings,
      getTrip: async (tripId) => trip?.tripId === tripId ? trip : null,
      verifyBearerToken,
    }),
    ratings,
  };
}

test('rating validation accepts scores 1 and 5 but rejects invalid ranges, comments and tips', () => {
  assert.deepEqual(validateRatingInput({ score: 1 }), { score: 1 });
  assert.deepEqual(validateRatingInput({ score: 5 }), { score: 5 });
  for (const input of [
    { score: 0 },
    { score: 6 },
    { score: 2.5 },
    { score: Number.NaN },
    { score: 3, comment: '' },
    { score: 3, comment: 'x'.repeat(1001) },
    { score: 3, tip: { amountMinor: -1, currency: 'USD' } },
    { score: 3, tip: { amountMinor: 100, currency: 'usd' } },
  ]) {
    assert.throws(() => validateRatingInput(input), RatingDomainError);
  }
});

test('only completed trip participants can rate and recipient is assigned to the other participant', () => {
  const trip = completedTrip();
  const riderRating = createTripRating(trip, 'rider_001', 'rider', { score: 5 });
  const driverRating = createTripRating(trip, 'driver_001', 'driver', { score: 4 });
  assert.equal(riderRating.recipientId, trip.driverId);
  assert.equal(driverRating.recipientId, trip.riderId);
  assert.throws(() => createTripRating(trip, 'rider_002', 'rider', { score: 5 }), /participant/);
  assert.throws(() => createTripRating({ ...trip, status: 'in_progress' }, 'rider_001', 'rider', { score: 5 }), /completed/);
});

test('rating endpoint is authenticated and follows the contract for valid and invalid submissions', async (t) => {
  const { app, ratings } = createTestApp();
  const origin = await listen(t, app);
  const path = `${ratingPath}/trip_001/ratings`;

  await assertContractResponse(await requestJson(origin, path, { body: { score: 5 } }), 401);
  await assertContractResponse(
    await requestJson(origin, path, { headers: adminHeaders, body: { score: 5 } }),
    403,
  );
  for (const body of [
    {},
    { score: 0 },
    { score: 6 },
    { score: 2.5 },
    { score: 4, comment: '' },
    { score: 4, comment: 'x'.repeat(1001) },
    { score: 4, tip: { amountMinor: -1, currency: 'USD' } },
    { score: 4, tip: { amountMinor: 500, currency: 'usd' } },
    { score: 4, extra: true },
  ]) {
    const response = await requestJson(origin, path, { headers: riderHeaders, body });
    const payload = await assertContractResponse(response, 422);
    assert.equal(payload.error.code, 'VALIDATION_FAILED');
  }

  const created = await assertContractResponse(
    await requestJson(origin, path, {
      headers: { ...riderHeaders, 'X-Correlation-ID': 'rating-test' },
      body: { score: 5, comment: 'Great trip', tip: { amountMinor: 500, currency: 'USD' } },
    }),
    201,
  );
  assert.equal(created.tripId, 'trip_001');
  assert.equal(created.score, 5);
  assert.match(created.id, /^[A-Za-z0-9_-]{1,128}$/);
  assert.equal(ratings.get('trip_001', 'rider_001').recipientId, 'driver_001');

  const duplicate = await assertContractResponse(
    await requestJson(origin, path, { headers: riderHeaders, body: { score: 4 } }),
    409,
  );
  assert.equal(duplicate.error.code, 'CONFLICT');

  const driverRating = await assertContractResponse(
    await requestJson(origin, path, { headers: driverHeaders, body: { score: 4 } }),
    201,
  );
  assert.equal(driverRating.score, 4);
});

test('rating rejects missing, incomplete and inaccessible trips without persisting', async (t) => {
  const ratings = {
    async create() {
      assert.fail('Ineligible ratings must not be persisted');
    },
  };
  const scenarios = [
    { trip: null, token: riderHeaders, expected: 404 },
    { trip: { ...completedTrip(), status: 'in_progress' }, token: riderHeaders, expected: 409 },
    { trip: completedTrip(), token: otherRiderHeaders, expected: 403 },
  ];
  for (const scenario of scenarios) {
    const { app } = createTestApp({ trip: scenario.trip, ratings });
    const origin = await listen(t, app);
    await assertContractResponse(
      await requestJson(origin, `${ratingPath}/trip_001/ratings`, {
        headers: scenario.token,
        body: { score: 4 },
      }),
      scenario.expected,
    );
  }
});

test('rating history is paginated, private to its recipient and ordered newest first', async (t) => {
  const ratings = createMemoryTripRatingRepository();
  await ratings.create(createTripRating(completedTrip('trip_001'), 'rider_001', 'rider', {
    score: 5, comment: 'Earlier',
  }, new Date('2026-11-25T14:00:00.000Z')));
  await ratings.create(createTripRating({
    ...completedTrip('trip_002'),
    riderId: 'rider_002',
  }, 'rider_002', 'rider', {
    score: 4, comment: 'Middle',
  }, new Date('2026-11-25T14:05:00.000Z')));
  await ratings.create(createTripRating(completedTrip('trip_003'), 'rider_001', 'rider', {
    score: 3, comment: 'Latest',
  }, new Date('2026-11-25T14:10:00.000Z')));

  const { app } = createTestApp({ ratings });
  const origin = await listen(t, app);
  const path = '/v1/users/driver_001/ratings';
  const first = await assertContractResponse(
    await requestGet(origin, `${path}?limit=2`, { headers: driverHeaders }),
    200,
    ratingHistory,
  );
  assert.deepEqual(first.items.map((item) => item.score), [3, 4]);
  assert.deepEqual(first.items.map((item) => item.comment), ['Latest', 'Middle']);
  assert.ok(first.page.nextCursor);

  const second = await assertContractResponse(
    await requestGet(origin, `${path}?limit=2&cursor=${first.page.nextCursor}`, { headers: driverHeaders }),
    200,
    ratingHistory,
  );
  assert.deepEqual(second.items.map((item) => item.score), [5]);
  assert.equal(second.page.nextCursor, null);

  await assertContractResponse(
    await requestGet(origin, path, { headers: riderHeaders }),
    404,
    ratingHistory,
  );
});

test('rating summary returns the known average and count and represents an empty history', async (t) => {
  const ratings = createMemoryTripRatingRepository();
  await ratings.create(createTripRating(completedTrip('trip_001'), 'rider_001', 'rider', { score: 5 }));
  await ratings.create(createTripRating({
    ...completedTrip('trip_002'),
    riderId: 'rider_002',
  }, 'rider_002', 'rider', { score: 4 }));
  await ratings.create(createTripRating(completedTrip('trip_003'), 'rider_001', 'rider', { score: 3 }));

  const { app } = createTestApp({ ratings });
  const origin = await listen(t, app);
  const summary = await assertContractResponse(
    await requestGet(origin, '/v1/users/driver_001/rating-summary', { headers: riderHeaders }),
    200,
    ratingSummary,
  );
  assert.deepEqual(summary, { userId: 'driver_001', average: 4, count: 3 });

  const emptySummary = await assertContractResponse(
    await requestGet(origin, '/v1/users/rider_002/rating-summary', { headers: riderHeaders }),
    200,
    ratingSummary,
  );
  assert.deepEqual(emptySummary, { userId: 'rider_002', average: null, count: 0 });

  const emptyHistory = await assertContractResponse(
    await requestGet(origin, '/v1/users/rider_002/ratings', { headers: otherRiderHeaders }),
    200,
    ratingHistory,
  );
  assert.deepEqual(emptyHistory, { items: [], page: { nextCursor: null } });
});

test('rating history rejects invalid pagination parameters', async (t) => {
  const { app } = createTestApp();
  const origin = await listen(t, app);
  for (const query of ['limit=0', 'limit=101', 'limit=invalid', 'cursor=not+base64', 'unknown=1']) {
    const response = await requestGet(origin, `/v1/users/driver_001/ratings?${query}`, { headers: driverHeaders });
    const body = await assertContractResponse(response, 400, ratingHistory);
    assert.equal(body.error.code, 'BAD_REQUEST');
  }
});
