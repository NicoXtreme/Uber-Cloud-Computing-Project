/**
 * E2E test: Driver rejection scenario
 * Validates that when a driver rejects an offer, the system handles it gracefully.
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

describe('E2E Rejection: Driver rejects offer', () => {
  let correlationId;
  let logger;

  before(async () => {
    logger = console;
    logger.info('[e2e] waiting for all services to be healthy');
    await waitForHealthy();
  });

  it('should handle driver rejection and attempt re-matching', async (testContext) => {
    correlationId = newCorrelationId();
    const scenario = new E2EScenarioLogger('rejection', correlationId);

    scenario.step('1/8 generating test accounts');
    const riderEmail = `rider-reject-${Date.now()}@e2e.local`;
    const driverEmail = `driver-reject-${Date.now()}@e2e.local`;
    const password = 'e2e-test-password-1234';

    scenario.step('2/8 registering rider via svc-01', { email: riderEmail });
    await fetchJson(`${SERVICES.svc01}/v1/auth/register`, {
      method: 'POST',
      body: JSON.stringify({
        email: riderEmail,
        password,
        displayName: 'E2E Rejection Rider',
        role: 'rider',
      }),
    }, correlationId);

    scenario.step('3/8 logging rider in');
    const riderLogin = await fetchJson(`${SERVICES.svc01}/v1/auth/login`, {
      method: 'POST',
      body: JSON.stringify({ email: riderEmail, password, otp: '000000' }),
    }, correlationId);
    const riderToken = riderLogin.accessToken;
    assert.ok(riderToken, 'rider token must be present');

    scenario.step('4/8 seeding approved driver in database');
    const { driverId } = await seedApprovedDriver({
      email: driverEmail,
      displayName: 'E2E Rejection Driver',
      password,
      plate: `REJ-${Date.now().toString().slice(-6)}`,
      make: 'Toyota',
      model: 'Corolla',
      year: 2023,
    });
    scenario.step('4/8 driver seeded', { driverId });

    scenario.step('5/8 logging driver in');
    const driverLogin = await fetchJson(`${SERVICES.svc01}/v1/auth/login`, {
      method: 'POST',
      body: JSON.stringify({ email: driverEmail, password, otp: '000000' }),
    }, correlationId);
    const driverToken = driverLogin.accessToken;
    assert.ok(driverToken, 'driver token must be present');

    scenario.step('6/8 marking driver available', { driverId });
    testContext.after(() => fetchJson(`${SERVICES.svc03}/v1/drivers/${driverId}/availability`, {
      method: 'PUT', body: JSON.stringify({ available: false }),
    }, correlationId));
    await fetchJson(`${SERVICES.svc03}/v1/drivers/${driverId}/availability`, {
      method: 'PUT',
      body: JSON.stringify({ available: true, location: LOCATIONS.pickup }),
    }, correlationId);

    scenario.step('7/8 posting and confirming ride request');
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
    scenario.step('7/8 ride request created', { requestId: ride.id });

    await fetchJson(`${SERVICES.svc02}/v1/ride-requests/${ride.id}/confirm`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${riderToken}`,
        'Idempotency-Key': correlationId,
      },
      body: JSON.stringify({ quoteId: ride.quote.id }),
    }, correlationId);

    scenario.step('8/8 waiting for driver offer and rejecting it');
    const offer = await retryUntil('driver-offer', async () => {
      const response = await globalThis.fetch(`${SERVICES.svc03}/v1/drivers/${driverId}/offers/current`);
      if (!response.ok) return null;
      return response.json();
    }, { timeoutMs: 30_000, logger: scenario });
    assert.ok(offer.id, 'offer must have id');
    scenario.step('8/8 offer received', { offerId: offer.id });

    const { driverId: replacementDriverId } = await seedApprovedDriver({
      email: `replacement-${Date.now()}@e2e.local`, displayName: 'Replacement Driver', password,
      plate: `R-${Date.now().toString().slice(-6)}`, make: 'Toyota', model: 'Corolla', year: 2023,
    });
    testContext.after(() => fetchJson(`${SERVICES.svc03}/v1/drivers/${replacementDriverId}/availability`, {
      method: 'PUT', body: JSON.stringify({ available: false }),
    }, correlationId));
    await fetchJson(`${SERVICES.svc03}/v1/drivers/${replacementDriverId}/availability`, {
      method: 'PUT', body: JSON.stringify({ available: true, location: LOCATIONS.pickup }),
    }, correlationId);
    const rejectedOffer = await fetchJson(`${SERVICES.svc03}/v1/offers/${offer.id}/reject`, {
      method: 'POST',
      body: JSON.stringify({ driverId }),
    }, correlationId);
    assert.equal(rejectedOffer.status, 'rejected');
    scenario.step('8/8 offer rejected', { offerId: offer.id });
    const replacement = await retryUntil('replacement-offer', async () => {
      const response = await fetch(`${SERVICES.svc03}/v1/drivers/${replacementDriverId}/offers/current`);
      if (!response.ok) return null;
      const candidate = await response.json();
      return candidate.rideRequestId === ride.id ? candidate : null;
    }, { timeoutMs: 15_000, logger: scenario });
    assert.equal(replacement.driverId, replacementDriverId);
    assert.notEqual(replacement.id, offer.id);

    scenario.step('validating rejection in event journal');
    const events = await retryUntil('rejection-event', async () => {
      const journal = await collectEventJournal(correlationId);
      const hasRejection = journal.some((e) =>
        e.type === 'OfferRejected' && e.data?.offerId === offer.id
      );
      if (hasRejection) return journal;
      return null;
    }, { timeoutMs: 20_000, logger: scenario });

    const hasRejectionEvent = events.some((e) =>
      e.type === 'OfferRejected' && e.data?.offerId === offer.id
    );
    assert.ok(hasRejectionEvent, 'event journal must contain rejection event');

    await scenario.finalize();
    scenario.step('✓ rejection handled', {
      capturedEvents: events.length,
      types: [...new Set(events.map((e) => e.type))],
    });

    logger.info('[e2e] ✓ rejection path completed', { correlationId, eventCount: events.length });
  });
});
