/**
 * Fan-out integration tests — verify that each event type reaches exactly
 * the queues defined in the routing table, with the message body unchanged.
 *
 * Requires a live ElasticMQ instance:
 *   docker compose --profile minimal up -d --wait elasticmq
 *   node --test tests/integration/messaging/fanout.test.mjs
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { publishLocalEvent, queuesFor } from '../../../infra/local/elasticmq/routing.mjs';
import { sqs, drain, deleteAll, purge, makeEvent } from './helpers.mjs';

// --- routing table under test -------------------------------------------

const ROUTES = [
  {
    type: 'RideRequested',
    source: 'svc-02',
    subscribers: ['svc-03-events', 'svc-05-events', 'demo-worker-events'],
  },
  {
    type: 'RideMatched',
    source: 'svc-03',
    subscribers: ['svc-02-events', 'svc-04-events', 'svc-06-events', 'svc-08-events'],
  },
  {
    type: 'TripCompleted',
    source: 'svc-04',
    subscribers: ['svc-03-events', 'svc-06-events', 'svc-07-events', 'svc-08-events'],
  },
  {
    type: 'TripCancelled',
    source: 'svc-04',
    subscribers: ['svc-03-events', 'svc-06-events', 'svc-07-events', 'svc-08-events'],
  },
  {
    type: 'SafetyIncidentReported',
    source: 'svc-07',
    subscribers: ['svc-01-events'],
  },
  {
    type: 'SafetyIncidentResolved',
    source: 'svc-07',
    subscribers: ['svc-08-events'],
  },
];

// -------------------------------------------------------------------------

test('queuesFor returns the expected subscriber list for each event type', () => {
  for (const { type, subscribers } of ROUTES) {
    assert.deepEqual(
      queuesFor(type).sort(),
      [...subscribers].sort(),
      `Wrong subscriber list for ${type}`,
    );
  }
});

for (const { type, source, subscribers } of ROUTES) {
  test(`fan-out: ${type} reaches all ${subscribers.length} subscriber(s) with an identical copy`, async () => {
    // purge first so leftover messages from previous runs don't interfere
    for (const q of subscribers) await purge(q);

    const event = makeEvent(type, source);
    await publishLocalEvent(sqs, event);

    for (const queueName of subscribers) {
      const { QueueUrl, messages } = await drain(queueName, { maxMessages: 1, waitSeconds: 3 });
      assert.equal(messages.length, 1, `${queueName} should have received exactly one message`);
      assert.deepEqual(
        JSON.parse(messages[0].Body),
        event,
        `${queueName}: message body must be byte-identical to what was published`,
      );
      await deleteAll(QueueUrl, messages);
    }
  });
}

test('fan-out preserves eventId across all subscriber queues', async () => {
  const subscribers = ['svc-03-events', 'svc-05-events', 'demo-worker-events'];
  for (const q of subscribers) await purge(q);

  const event = makeEvent('RideRequested', 'svc-02', {}, { eventId: 'fanout-id-check-001' });
  await publishLocalEvent(sqs, event);

  for (const queueName of subscribers) {
    const { QueueUrl, messages } = await drain(queueName, { maxMessages: 1, waitSeconds: 3 });
    assert.equal(messages.length, 1);
    assert.equal(JSON.parse(messages[0].Body).eventId, 'fanout-id-check-001');
    await deleteAll(QueueUrl, messages);
  }
});

test('publishLocalEvent throws when given an unknown event type', async () => {
  const event = makeEvent('UnknownEventXYZ', 'svc-99');
  await assert.rejects(
    () => publishLocalEvent(sqs, event),
    /No local event route/,
  );
});
