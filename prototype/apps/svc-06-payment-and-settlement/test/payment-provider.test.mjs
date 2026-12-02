import assert from 'node:assert/strict';
import test from 'node:test';
import { PaymentRepositoryError } from '../dist/domain/errors.js';
import {
  mapProviderOutcomeToStatus,
  paymentProviderOutcomes,
} from '../dist/domain/payment-provider.js';
import { SimulatedPaymentProvider } from '../dist/infrastructure/simulated-payment-provider.js';

const sampleAmount = { amountMinor: 1_870_000, currency: 'COP' };

test('mapProviderOutcomeToStatus maps every outcome to a documented PaymentOrderStatus', () => {
  assert.equal(mapProviderOutcomeToStatus('approved'), 'captured');
  assert.equal(mapProviderOutcomeToStatus('declined'), 'failed');
  assert.equal(mapProviderOutcomeToStatus('timeout'), 'pending');
});

test('provider: fixtures reproduce approved, declined and timeout deterministically', async () => {
  const provider = new SimulatedPaymentProvider({
    outcomesByTripId: {
      'trip-ok': 'approved',
      'trip-decline': 'declined',
      'trip-timeout': 'timeout',
    },
    defaultOutcome: 'approved',
  });

  const approved = await provider.charge({ tripId: 'trip-ok', amount: sampleAmount });
  assert.equal(approved.outcome, 'approved');
  assert.equal(approved.declineReason, undefined);

  const declined = await provider.charge({ tripId: 'trip-decline', amount: sampleAmount });
  assert.equal(declined.outcome, 'declined');
  assert.equal(declined.declineReason, 'insufficient_funds');

  const timedOut = await provider.charge({ tripId: 'trip-timeout', amount: sampleAmount });
  assert.equal(timedOut.outcome, 'timeout');
  assert.equal(timedOut.declineReason, 'provider_timeout');
});

test('provider: identical requests return identical provider references (deterministic fingerprint)', async () => {
  const provider = new SimulatedPaymentProvider();
  const first = await provider.charge({ tripId: 'trip-1', amount: sampleAmount });
  const second = await provider.charge({ tripId: 'trip-1', amount: sampleAmount });
  assert.equal(first.providerReference, second.providerReference);
  assert.match(first.providerReference, /^sim_[0-9a-f]{24}$/);
});

test('provider: fingerprint changes with amount or currency, isolating distinct trips', async () => {
  const provider = new SimulatedPaymentProvider();
  const base = await provider.charge({ tripId: 'trip-1', amount: sampleAmount });
  const differentAmount = await provider.charge({
    tripId: 'trip-1',
    amount: { amountMinor: sampleAmount.amountMinor + 1, currency: sampleAmount.currency },
  });
  const differentCurrency = await provider.charge({
    tripId: 'trip-1',
    amount: { amountMinor: sampleAmount.amountMinor, currency: 'USD' },
  });
  const differentTrip = await provider.charge({ tripId: 'trip-2', amount: sampleAmount });
  const references = new Set([
    base.providerReference,
    differentAmount.providerReference,
    differentCurrency.providerReference,
    differentTrip.providerReference,
  ]);
  assert.equal(references.size, 4);
});

test('provider: unknown trip ids fall back to the configured default outcome', async () => {
  const provider = new SimulatedPaymentProvider({ defaultOutcome: 'declined' });
  const result = await provider.charge({ tripId: 'unmapped-trip', amount: sampleAmount });
  assert.equal(result.outcome, 'declined');
  assert.equal(result.declineReason, 'insufficient_funds');
});

test('provider: end-to-end mapping from outcome to PaymentOrderStatus', async () => {
  const provider = new SimulatedPaymentProvider({
    outcomesByTripId: { 'trip-ok': 'approved', 'trip-nope': 'declined', 'trip-slow': 'timeout' },
  });
  const cases = [
    ['trip-ok', 'captured'],
    ['trip-nope', 'failed'],
    ['trip-slow', 'pending'],
  ];
  for (const [tripId, expected] of cases) {
    const { outcome } = await provider.charge({ tripId, amount: sampleAmount });
    assert.equal(mapProviderOutcomeToStatus(outcome), expected);
  }
});

test('provider: normalizes trimmed trip ids and uppercases currency', async () => {
  const provider = new SimulatedPaymentProvider({ outcomesByTripId: { 'trip-ok': 'approved' } });
  const result = await provider.charge({
    tripId: '  trip-ok  ',
    amount: { amountMinor: 1_000, currency: 'cop' },
  });
  assert.equal(result.outcome, 'approved');
  // Reference matches the normalized (trimmed + uppercase) fingerprint.
  const baseline = await provider.charge({ tripId: 'trip-ok', amount: { amountMinor: 1_000, currency: 'COP' } });
  assert.equal(result.providerReference, baseline.providerReference);
});

test('provider: rejects malformed charge requests as validation_failed', async () => {
  const provider = new SimulatedPaymentProvider();
  async function assertValidation(fn) {
    await assert.rejects(fn, (error) => error instanceof PaymentRepositoryError && error.code === 'validation_failed');
  }
  await assertValidation(() => provider.charge({ tripId: '', amount: sampleAmount }));
  await assertValidation(() => provider.charge({ tripId: 't', amount: { amountMinor: -1, currency: 'USD' } }));
  await assertValidation(() => provider.charge({ tripId: 't', amount: { amountMinor: 1.5, currency: 'USD' } }));
  await assertValidation(() => provider.charge({ tripId: 't', amount: { amountMinor: 1, currency: 'US' } }));
});

test('provider: constructor rejects an unknown defaultOutcome', () => {
  assert.throws(
    () => new SimulatedPaymentProvider({ defaultOutcome: 'bogus' }),
    /defaultOutcome must be one of/,
  );
});

test('paymentProviderOutcomes enumerates exactly approved, declined, timeout', () => {
  assert.deepEqual([...paymentProviderOutcomes], ['approved', 'declined', 'timeout']);
});
