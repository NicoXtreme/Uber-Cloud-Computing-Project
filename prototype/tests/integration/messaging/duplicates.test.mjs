/**
 * Duplicate-delivery and idempotency tests.
 *
 * SQS at-least-once semantics mean the same message may arrive more than once.
 * These tests verify that:
 *   - a producer that retries with the same eventId sends two independent SQS
 *     messages (ElasticMQ has no dedup — that is the consumer's responsibility)
 *   - both copies carry the same eventId so a consumer can detect the duplicate
 *
 * Requires a live ElasticMQ instance.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { publishLocalEvent } from '../../../infra/local/elasticmq/routing.mjs';
import { sqs, drain, deleteAll, purge, makeEvent } from './helpers.mjs';

test('retrying a publish with the same eventId delivers two copies to each subscriber', async () => {
  const queue = 'svc-03-events';
  await purge(queue);
  await purge('svc-05-events');
  await purge('demo-worker-events');

  const event = makeEvent('RideRequested', 'svc-02', {}, { eventId: 'dup-test-001' });

  // simulate a producer retry: publish the same event twice
  await publishLocalEvent(sqs, event);
  await publishLocalEvent(sqs, event);

  const { QueueUrl, messages } = await drain(queue, { maxMessages: 10, waitSeconds: 3 });
  assert.equal(messages.length, 2, 'both copies must be present — consumer dedup is not in the broker');

  const eventIds = messages.map((m) => JSON.parse(m.Body).eventId);
  assert.ok(eventIds.every((id) => id === 'dup-test-001'), 'both copies carry the same eventId');

  await deleteAll(QueueUrl, messages);
  // clean the other subscribers
  for (const q of ['svc-05-events', 'demo-worker-events']) {
    const { QueueUrl: url, messages: msgs } = await drain(q, { maxMessages: 10, waitSeconds: 1 });
    await deleteAll(url, msgs);
  }
});

test('two different eventIds for the same event type are delivered as separate messages', async () => {
  const queue = 'svc-03-events';
  await purge(queue);
  await purge('svc-05-events');
  await purge('demo-worker-events');

  const eventA = makeEvent('RideRequested', 'svc-02', {}, { eventId: 'unique-id-A' });
  const eventB = makeEvent('RideRequested', 'svc-02', {}, { eventId: 'unique-id-B' });

  await publishLocalEvent(sqs, eventA);
  await publishLocalEvent(sqs, eventB);

  const { QueueUrl, messages } = await drain(queue, { maxMessages: 10, waitSeconds: 3 });
  assert.equal(messages.length, 2);

  const ids = new Set(messages.map((m) => JSON.parse(m.Body).eventId));
  assert.ok(ids.has('unique-id-A'));
  assert.ok(ids.has('unique-id-B'));

  await deleteAll(QueueUrl, messages);
  for (const q of ['svc-05-events', 'demo-worker-events']) {
    const { QueueUrl: url, messages: msgs } = await drain(q, { maxMessages: 10, waitSeconds: 1 });
    await deleteAll(url, msgs);
  }
});
