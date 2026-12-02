import assert from 'node:assert/strict';
import test from 'node:test';
import { PaymentRepositoryError } from '../dist/domain/errors.js';
import { normalizeNewPaymentOrder } from '../dist/domain/payment-order.js';

function assertValidation(fn) {
  assert.throws(fn, (error) => error instanceof PaymentRepositoryError && error.code === 'validation_failed');
}

test('normalizeNewPaymentOrder trims trip id, uppercases currency, defaults status', () => {
  const normalized = normalizeNewPaymentOrder({
    tripId: '  11111111-2222-3333-4444-555555555555  ',
    amount: { amountMinor: 1_870_000, currency: ' cop ' },
  });
  assert.equal(normalized.tripId, '11111111-2222-3333-4444-555555555555');
  assert.equal(normalized.amount.currency, 'COP');
  assert.equal(normalized.amount.amountMinor, 1_870_000);
  assert.equal(normalized.status, 'pending');
});

test('normalizeNewPaymentOrder accepts every documented status', () => {
  for (const status of ['pending', 'authorized', 'captured', 'failed', 'refunded']) {
    const normalized = normalizeNewPaymentOrder({
      tripId: 'trip',
      amount: { amountMinor: 0, currency: 'USD' },
      status,
    });
    assert.equal(normalized.status, status);
  }
});

test('normalizeNewPaymentOrder rejects malformed inputs', () => {
  assertValidation(() => normalizeNewPaymentOrder({ tripId: '', amount: { amountMinor: 1, currency: 'USD' } }));
  assertValidation(() => normalizeNewPaymentOrder({ tripId: 't', amount: { amountMinor: -1, currency: 'USD' } }));
  assertValidation(() => normalizeNewPaymentOrder({ tripId: 't', amount: { amountMinor: 1.5, currency: 'USD' } }));
  assertValidation(() => normalizeNewPaymentOrder({ tripId: 't', amount: { amountMinor: 1, currency: 'US' } }));
  assertValidation(() => normalizeNewPaymentOrder({ tripId: 't', amount: { amountMinor: 1, currency: 'usd$' } }));
  assertValidation(() => normalizeNewPaymentOrder({ tripId: 't', amount: { amountMinor: 1, currency: 'USD' }, status: 'unknown' }));
});
