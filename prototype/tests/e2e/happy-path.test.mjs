/**
 * E2E test: Happy path ride lifecycle validation
 * Validates rider registration → quote → match → trip → payment chain.
 */
import { describe, it, before } from 'node:test';
import assert from 'node:assert/strict';
import {
  SERVICES,
  LOCATIONS,
  fetchJson,
  retryUntil,
  waitForHealthy,
  collectEventJournal,
  newCorrelationId,
  E2EScenarioLogger,
} from './helpers.mjs';
import { seedApprovedDriver } from '../../tools/demo/seed-accounts.mjs';

describe('E2E Happy Path: Complete Ride Lifecycle', () => {
  let correlationId;
  let logger;

  before(async () => {
    logger = console;
    logger.info('[e2e] waiting for all services to be healthy');
    await waitForHealthy();
  });

  it('should complete a full ride from registration to payment', async (testContext) => {
    correlationId = newCorrelationId();
    const scenario = new E2EScenarioLogger('happy-path', correlationId);

    scenario.step('1/10 generating test accounts');
    const riderEmail = `rider-${Date.now()}@e2e.local`;
    const driverEmail = `driver-${Date.now()}@e2e.local`;
    const password = 'e2e-test-password-1234';

    scenario.step('2/10 registering rider via svc-01', { email: riderEmail });
    const rider = await fetchJson(`${SERVICES.svc01}/v1/auth/register`, {
      method: 'POST',
      body: JSON.stringify({
        email: riderEmail,
        password,
        displayName: 'E2E Rider',
        role: 'rider',
      }),
    }, correlationId);

    scenario.step('3/10 logging rider in');
    const riderLogin = await fetchJson(`${SERVICES.svc01}/v1/auth/login`, {
      method: 'POST',
      body: JSON.stringify({ email: riderEmail, password, otp: '000000' }),
    }, correlationId);
    const riderToken = riderLogin.accessToken;
    assert.ok(riderToken, 'rider token must be present');
    const riderHeaders = { Authorization: `Bearer ${riderToken}` };
    const notifications = `${SERVICES.svc08}/v1/users/${rider.id}`;
    const channels = { email: true, sms: false, push: false };
    await fetchJson(`${notifications}/notification-preferences`, {
      method: 'PUT', headers: riderHeaders, body: JSON.stringify(channels),
    }, correlationId);
    const preferences = await fetchJson(`${notifications}/notification-preferences`, { headers: riderHeaders }, correlationId);
    assert.deepEqual(preferences, channels);

    scenario.step('4/10 seeding approved driver in database');
    const { driverId } = await seedApprovedDriver({
      email: driverEmail,
      displayName: 'E2E Driver',
      password,
      plate: `E2E-${Date.now().toString().slice(-6)}`,
      make: 'Toyota',
      model: 'Corolla',
      year: 2023,
    });
    scenario.step('4/10 driver seeded', { driverId });

    scenario.step('5/10 logging driver in');
    const driverLogin = await fetchJson(`${SERVICES.svc01}/v1/auth/login`, {
      method: 'POST',
      body: JSON.stringify({ email: driverEmail, password, otp: '000000' }),
    }, correlationId);
    const driverToken = driverLogin.accessToken;
    assert.ok(driverToken, 'driver token must be present');

    scenario.step('6/10 marking driver available', { driverId });
    testContext.after(() => fetchJson(`${SERVICES.svc03}/v1/drivers/${driverId}/availability`, {
      method: 'PUT', body: JSON.stringify({ available: false }),
    }, correlationId));
    await fetchJson(`${SERVICES.svc03}/v1/drivers/${driverId}/availability`, {
      method: 'PUT',
      body: JSON.stringify({ available: true, location: LOCATIONS.pickup }),
    }, correlationId);

    scenario.step('7/10 posting ride request');
    const ride = await fetchJson(`${SERVICES.svc02}/v1/ride-requests`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${riderToken}` },
      body: JSON.stringify({
        pickup: LOCATIONS.pickup,
        destination: LOCATIONS.destination,
        serviceType: 'standard',
      }),
    }, correlationId);
    assert.ok(ride.id, 'ride request must have id');
    assert.ok(ride.quote?.id, 'ride must have quote');
    scenario.step('7/10 ride request created', { requestId: ride.id, quoteId: ride.quote.id });

    scenario.step('8/10 confirming ride request');
    await fetchJson(`${SERVICES.svc02}/v1/ride-requests/${ride.id}/confirm`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${riderToken}`,
        'Idempotency-Key': correlationId,
      },
      body: JSON.stringify({ quoteId: ride.quote.id }),
    }, correlationId);

    scenario.step('9/10 waiting for driver offer and accepting');
    const offer = await retryUntil('driver-offer', async () => {
      const response = await globalThis.fetch(`${SERVICES.svc03}/v1/drivers/${driverId}/offers/current`);
      if (!response.ok) return null;
      return response.json();
    }, { timeoutMs: 30_000, logger: scenario });
    assert.ok(offer.id, 'offer must have id');
    scenario.step('9/10 offer received', { offerId: offer.id });

    await fetchJson(`${SERVICES.svc03}/v1/offers/${offer.id}/accept`, {
      method: 'POST',
      body: JSON.stringify({ driverId }),
    }, correlationId);

    scenario.step('10/10 waiting for trip creation and completing trip');
    const tripId = `trip_${ride.id}`;
    await retryUntil('trip-created', async () => {
      const response = await globalThis.fetch(`${SERVICES.svc04}/v1/trips/${tripId}`, {
        headers: { Authorization: `Bearer ${driverToken}` },
      });
      return response.ok ? response.json() : null;
    }, { timeoutMs: 30_000, logger: scenario });
    scenario.step('10/10 trip created', { tripId });

    await fetchJson(`${SERVICES.svc04}/v1/trips/${tripId}/pickup-confirmation`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${driverToken}` },
    }, correlationId);

    await fetchJson(`${SERVICES.svc04}/v1/trips/${tripId}/complete`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${driverToken}` },
    }, correlationId);
    scenario.step('10/10 trip completed');

    scenario.step('validating event journal');
    const requiredEvents = ['RideMatched', 'TripCompleted', 'PaymentCaptured'];
    const events = await retryUntil('event-journal-validation', async () => {
      const journal = await collectEventJournal(correlationId);
      const types = new Set(journal.map((e) => e.type));
      if (requiredEvents.every((t) => types.has(t))) return journal;
      return null;
    }, { timeoutMs: 45_000, logger: scenario });

    const capturedTypes = new Set(events.map((e) => e.type));
    for (const required of requiredEvents) {
      assert.ok(capturedTypes.has(required), `event journal must contain ${required}`);
    }

    const rating = await fetchJson(`${SERVICES.svc07}/v1/trips/${tripId}/ratings`, {
      method: 'POST', headers: riderHeaders, body: JSON.stringify({ score: 5 }),
    }, correlationId);
    assert.equal(rating.tripId, tripId);
    assert.equal(rating.score, 5);
    const incident = await fetchJson(`${SERVICES.svc07}/v1/incidents`, {
      method: 'POST', headers: riderHeaders,
      body: JSON.stringify({ tripId, category: 'safety', description: 'Local flow verification' }),
    }, correlationId);
    const storedIncident = await fetchJson(`${SERVICES.svc07}/v1/incidents/${incident.id}`, { headers: riderHeaders }, correlationId);
    assert.equal(storedIncident.id, incident.id);
    const history = await fetchJson(`${notifications}/notifications`, { headers: riderHeaders }, correlationId);
    assert.ok(history.items.some((notification) => notification.status === 'delivered'));
    scenario.step('rating, incident, notification preferences and delivered history verified');

    await scenario.finalize();
    scenario.step('✓ lifecycle validated', {
      capturedEvents: events.length,
      types: [...capturedTypes],
    });

    // Optional: write evidence to file if needed
    logger.info('[e2e] ✓ happy path completed', { correlationId, eventCount: events.length });
  });
});
