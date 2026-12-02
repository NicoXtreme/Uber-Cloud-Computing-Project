import assert from 'node:assert/strict';
import test from 'node:test';
import { applyMatchingOutcome, pollMatchingOutcomes } from '../scripts/matching-consumer.mjs';

const event = {
  version: 1, eventId: 'match-1', correlationId: 'trace-1', occurredAt: '2026-12-02T12:00:00Z',
  type: 'RideMatched', source: 'svc-03', data: { requestId: 'ride-1', riderId: 'rider-1', driverId: 'driver-1' },
};

test('only applies a valid matching outcome once to the owned searching ride', async () => {
  let ride = { riderId: 'rider-1', status: 'searching', revision: 1 };
  const repository = {
    findById: async () => ride,
    async transition(id, revision, change) {
      assert.equal(id, 'ride-1');
      assert.equal(revision, 1);
      ride = { ...ride, status: change.status, revision: 2 };
    },
  };
  assert.equal(await applyMatchingOutcome(repository, { ...event, data: { ...event.data, riderId: 'other' } }), 'invalid');
  assert.equal(await applyMatchingOutcome(repository, event), 'applied');
  assert.equal(await applyMatchingOutcome(repository, event), 'ignored');
  assert.deepEqual(ride, { riderId: 'rider-1', status: 'matched', revision: 2 });
});

test('acknowledges only messages that were applied or terminal', async () => {
  const receipts = [];
  const sqs = async (operation, input) => {
    if (operation === 'GetQueueUrl') return { QueueUrl: 'queue' };
    if (operation === 'ReceiveMessage') return { Messages: [
      { Body: '{', ReceiptHandle: 'malformed' },
      { Body: JSON.stringify(event), ReceiptHandle: 'valid' },
    ] };
    receipts.push(input.ReceiptHandle);
  };
  const repository = { findById: async () => ({ riderId: 'rider-1', status: 'cancelled', revision: 2 }) };
  await pollMatchingOutcomes(sqs, repository);
  assert.deepEqual(receipts, ['valid']);
});
