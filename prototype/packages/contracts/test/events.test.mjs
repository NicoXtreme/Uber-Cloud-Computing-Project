import assert from 'node:assert/strict';
import test from 'node:test';
import { validateEvent, validateRideRequestedEvent } from '../dist/index.js';
import { listFixtures, loadEventRegistry, validateEventWithSchema } from '../scripts/events.mjs';

const registry = loadEventRegistry();

test('all domain event JSON schemas compile and expose expected event types', () => {
  for (const eventType of [
    'RideRequested',
    'RideMatched',
    'RideRequestCancelled',
    'TripStarted',
    'TripCompleted',
    'TripCancelled',
    'DriverLocationUpdated',
    'PaymentCaptured',
    'PaymentFailed',
    'PayoutScheduled',
    'InvoiceIssued',
    'SafetyIncidentReported',
    'SafetyIncidentResolved',
    'DriverApproved',
    'DriverSuspended',
  ]) {
    assert.ok(registry.validators.has(eventType), `Missing schema for ${eventType}`);
  }
});

test('all valid fixtures including RideRequested and RideMatched pass schema and runtime validation', () => {
  const fixtures = listFixtures('valid');
  const seenTypes = new Set();

  for (const { name, data } of fixtures) {
    const schemaResult = validateEventWithSchema(registry, data);
    assert.ok(schemaResult.valid, `${name}: ${JSON.stringify(schemaResult.errors)}`);

    const runtimeResult = validateEvent(data);
    assert.ok(runtimeResult.valid, `${name}: ${JSON.stringify(runtimeResult.errors)}`);
    seenTypes.add(runtimeResult.event.eventType);
  }

  assert.ok(seenTypes.has('RideRequested'), 'Expected RideRequested valid fixture');
  assert.ok(seenTypes.has('RideMatched'), 'Expected RideMatched valid fixture');
});

test('all invalid fixtures are rejected by both JSON Schema and runtime validation', () => {
  const fixtures = listFixtures('invalid');
  assert.ok(fixtures.length >= 10, 'Expected comprehensive invalid event fixtures');

  for (const { name, data } of fixtures) {
    const schemaResult = validateEventWithSchema(registry, data);
    assert.equal(schemaResult.valid, false, `Schema unexpectedly accepted invalid fixture ${name}`);

    const runtimeResult = validateEvent(data);
    assert.equal(runtimeResult.valid, false, `Runtime validator unexpectedly accepted invalid fixture ${name}`);
    assert.ok(runtimeResult.errors.length > 0, `Expected error details for ${name}`);
  }
});

test('validateRideRequestedEvent accepts RideRequested and rejects other valid event types', () => {
  const validByName = new Map(listFixtures('valid').map((fixture) => [fixture.name, fixture.data]));
  const rideRequested = validByName.get('ride-requested.json');
  const rideMatched = validByName.get('ride-matched.json');

  assert.equal(validateRideRequestedEvent(rideRequested).valid, true);
  assert.equal(validateRideRequestedEvent(rideMatched).valid, false);
});
