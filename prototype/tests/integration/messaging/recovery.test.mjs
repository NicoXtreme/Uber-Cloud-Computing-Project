/**
 * Broker recovery tests — simulate a broker restart and verify that:
 *   - messages published before the restart are gone (ElasticMQ is in-memory)
 *   - a producer that retries after the restart re-delivers with the same eventId
 *   - the re-delivered message reaches all subscribers intact
 *
 * "Restart" is simulated by purging all relevant queues (which mirrors what
 * happens when an in-memory broker restarts: all state is lost). The test
 * then re-publishes with the same eventId to verify the recovery path.
 *
 * Requires a live ElasticMQ instance.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { publishLocalEvent } from '../../../infra/local/elasticmq/routing.mjs';
import { sqs, drain, deleteAll, purge, makeEvent } from './helpers.mjs';

test('after simulated broker restart, re-publishing with the same eventId delivers to all subscribers', async () => {
  const subscribers = ['svc-03-events', 'svc-05-events', 'demo-worker-events'];
  for (const q of subscribers) await purge(q);

  const eventId = 'recovery-test-001';
  const event = makeEvent('RideRequested', 'svc-02', {
    requestId: 'req-recovery',
    riderId: 'rider-recovery',
    pickup: { latitude: 4.6, longitude: -74.1 },
    destination: { latitude: 4.7, longitude: -74.05 },
    serviceType: 'standard',
  }, { eventId });

  // First publish — simulates original send before "restart"
  await publishLocalEvent(sqs, event);

  // Simulate broker restart: purge queues (in-memory broker loses all messages)
  for (const q of subscribers) await purge(q);

  // After restart queues are empty
  for (const q of subscribers) {
    const { messages } = await drain(q, { maxMessages: 1, waitSeconds: 0 });
    assert.equal(messages.length, 0, `${q} must be empty after simulated restart`);
  }

  // Producer retries with the same eventId
  await publishLocalEvent(sqs, event);

  // All subscribers receive the re-delivered message with the original eventId
  for (const queueName of subscribers) {
    const { QueueUrl, messages } = await drain(queueName, { maxMessages: 1, waitSeconds: 3 });
    assert.equal(messages.length, 1, `${queueName} must receive the re-delivered message`);
    const body = JSON.parse(messages[0].Body);
    assert.equal(body.eventId, eventId, 'recovery must preserve the original eventId');
    await deleteAll(QueueUrl, messages);
  }
});

test('partial fan-out failure: remaining queues can be retried independently', async () => {
  // This test verifies that if a producer sends to some queues but not others
  // (interrupted fan-out), retrying the full publish duplicates already-received
  // queues but ensures the missed ones are covered. The consumer's dedup by
  // eventId is what makes this safe.
  const subscribers = ['svc-03-events', 'svc-05-events', 'demo-worker-events'];
  for (const q of subscribers) await purge(q);

  const eventId = 'partial-fanout-001';
  const event = makeEvent('RideRequested', 'svc-02', {}, { eventId });

  // Simulate partial delivery: manually send to only the first subscriber
  const { QueueUrl: firstUrl } = await sqs('GetQueueUrl', { QueueName: subscribers[0] });
  await sqs('SendMessage', { QueueUrl: firstUrl, MessageBody: JSON.stringify(event) });

  // Producer retries the full fan-out
  await publishLocalEvent(sqs, event);

  // First queue gets two copies (the manual + the retry)
  const { QueueUrl: q0Url, messages: q0msgs } = await drain(subscribers[0], { maxMessages: 10, waitSeconds: 2 });
  assert.equal(q0msgs.length, 2, 'first queue receives 2 copies after partial + retry');
  assert.ok(q0msgs.every((m) => JSON.parse(m.Body).eventId === eventId));
  await deleteAll(q0Url, q0msgs);

  // Other queues receive exactly one copy from the retry
  for (const queueName of subscribers.slice(1)) {
    const { QueueUrl, messages } = await drain(queueName, { maxMessages: 10, waitSeconds: 2 });
    assert.equal(messages.length, 1, `${queueName} receives exactly one copy`);
    assert.equal(JSON.parse(messages[0].Body).eventId, eventId);
    await deleteAll(QueueUrl, messages);
  }
});
