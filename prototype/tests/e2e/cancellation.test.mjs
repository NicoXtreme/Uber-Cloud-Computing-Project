/**
 * E2E test: Rider cancellation before match
 * Validates that a rider can cancel a ride request before driver match occurs.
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

describe('E2E Cancellation: Rider cancels before match', () => {
  let correlationId;
  let logger;

  before(async () => {
    logger = console;
    logger.info('[e2e] waiting for all services to be healthy');
    await waitForHealthy();
  });

  it('should allow rider to cancel ride request before driver match', async () => {
    correlationId = newCorrelationId();
    const scenario = new E2EScenarioLogger('cancellation', correlationId);

    scenario.step('1/5 generating test rider account');
    const riderEmail = `rider-cancel-${Date.now()}@e2e.local`;
    const password = 'e2e-test-password-1234';

    scenario.step('2/5 registering rider via svc-01', { email: riderEmail });
    await fetchJson(`${SERVICES.svc01}/v1/auth/register`, {
      method: 'POST',
      body: JSON.stringify({
        email: riderEmail,
        password,
        displayName: 'E2E Cancellation Rider',
        role: 'rider',
      }),
    }, correlationId);

    scenario.step('3/5 logging rider in');
    const riderLogin = await fetchJson(`${SERVICES.svc01}/v1/auth/login`, {
      method: 'POST',
      body: JSON.stringify({ email: riderEmail, password, otp: '000000' }),
    }, correlationId);
    const riderToken = riderLogin.accessToken;
    assert.ok(riderToken, 'rider token must be present');

    scenario.step('4/5 posting ride request (no driver available)');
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
    scenario.step('4/5 ride request created', { requestId: ride.id });

    scenario.step('5/5 confirming and immediately canceling ride request');
    await fetchJson(`${SERVICES.svc02}/v1/ride-requests/${ride.id}/confirm`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${riderToken}`,
        'Idempotency-Key': correlationId,
      },
      body: JSON.stringify({ quoteId: ride.quote.id }),
    }, correlationId);

    // Cancel immediately (before match)
    const cancelResponse = await fetchJson(`${SERVICES.svc02}/v1/ride-requests/${ride.id}/cancel`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${riderToken}` },
    }, correlationId);
    assert.equal(cancelResponse.status, 'cancelled');
    const persisted = await fetchJson(`${SERVICES.svc02}/v1/ride-requests/${ride.id}`, {
      headers: { Authorization: `Bearer ${riderToken}` },
    }, correlationId);
    assert.equal(persisted.status, 'cancelled');
    scenario.step('5/5 ride request canceled', { requestId: ride.id });

    scenario.step('validating cancellation in event journal');
    const events = await retryUntil('cancellation-event', async () => {
      const journal = await collectEventJournal(correlationId);
      const hasCancellation = journal.some((e) =>
        e.type === 'RideCancelled' && e.data?.requestId === ride.id
      );
      if (hasCancellation) return journal;
      return null;
    }, { timeoutMs: 20_000, logger: scenario });

    const hasCancellationEvent = events.some((e) =>
      e.type === 'RideCancelled' && e.data?.requestId === ride.id
    );
    assert.ok(hasCancellationEvent, 'event journal must contain cancellation event');

    await scenario.finalize();
    scenario.step('✓ cancellation validated', {
      capturedEvents: events.length,
      types: [...new Set(events.map((e) => e.type))],
    });

    logger.info('[e2e] ✓ cancellation path completed', { correlationId, eventCount: events.length });
  });
});
