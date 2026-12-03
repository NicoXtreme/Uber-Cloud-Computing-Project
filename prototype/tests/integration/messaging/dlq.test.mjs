/**
 * Dead-letter queue tests — verify that after `maxReceiveCount` (3) failed
 * receives the message is moved to the DLQ by ElasticMQ's redrive policy.
 *
 * Strategy: receive a message without deleting it and let the visibility
 * timeout expire three times. ElasticMQ will move it to the DLQ on the
 * fourth receive attempt.
 *
 * We use a very short visibility timeout by overriding it per-receive
 * (VisibilityTimeout=1) so the test does not need to wait 30 seconds.
 *
 * Requires a live ElasticMQ instance.
 */
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import test from 'node:test';
import { publishLocalEvent } from '../../../infra/local/elasticmq/routing.mjs';
import { sqs, purge, makeEvent } from './helpers.mjs';

async function receiveOne(QueueUrl, visibilityTimeout = 1) {
  const { Messages = [] } = await sqs('ReceiveMessage', {
    QueueUrl,
    MaxNumberOfMessages: 1,
    WaitTimeSeconds: 2,
    VisibilityTimeout: visibilityTimeout,
  });
  return Messages[0] ?? null;
}

test('message is moved to DLQ after 3 failed receives (redrive policy)', async () => {
  // Use svc-08-events which has SafetyIncidentResolved as a simple isolated queue.
  const mainQueue = 'svc-07-events';
  const dlqName = 'svc-07-dlq';
  await purge(mainQueue);
  await purge(dlqName);

  const { QueueUrl: mainUrl } = await sqs('GetQueueUrl', { QueueName: mainQueue });
  const { QueueUrl: dlqUrl } = await sqs('GetQueueUrl', { QueueName: dlqName });

  // Publish a TripCompleted event which routes to svc-07-events
  const event = makeEvent('TripCompleted', 'svc-04', {
    tripId: 'trip-dlq-test',
    requestId: 'req-dlq-test',
    riderId: 'rider-dlq',
    driverId: 'driver-dlq',
    completedAt: new Date().toISOString(),
    distanceMeters: 1000,
    durationSeconds: 120,
  }, { eventId: 'dlq-test-event-001' });

  // Also need to clean up the other TripCompleted subscribers
  for (const q of ['svc-03-events', 'svc-06-events', 'svc-08-events']) await purge(q);
  await publishLocalEvent(sqs, event);
  for (const q of ['svc-03-events', 'svc-06-events', 'svc-08-events']) {
    const { QueueUrl, messages } = await (async () => {
      const { QueueUrl: u } = await sqs('GetQueueUrl', { QueueName: q });
      const { Messages = [] } = await sqs('ReceiveMessage', { QueueUrl: u, MaxNumberOfMessages: 1, WaitTimeSeconds: 1 });
      return { QueueUrl: u, messages: Messages };
    })();
    for (const m of messages) await sqs('DeleteMessage', { QueueUrl, ReceiptHandle: m.ReceiptHandle });
  }

  // Receive 3 times without deleting, letting visibility timeout expire each time.
  // maxReceiveCount = 3, so after the 3rd the message should land in the DLQ.
  for (let attempt = 1; attempt <= 3; attempt++) {
    const msg = await receiveOne(mainUrl, 1);
    assert.ok(msg, `attempt ${attempt}: should still receive the message from the main queue`);
    assert.equal(JSON.parse(msg.Body).eventId, 'dlq-test-event-001');
    // let visibility expire
    await sleep(1500);
  }

  // After 3 failed receives ElasticMQ moves it to the DLQ.
  // The message should no longer be in the main queue.
  const stillInMain = await receiveOne(mainUrl, 1);
  assert.equal(stillInMain, null, 'message must have left the main queue after 3 failed receives');

  // And it should now be in the DLQ.
  const dlqMsg = await receiveOne(dlqUrl, 30);
  assert.ok(dlqMsg, 'message must have been moved to the DLQ');
  assert.equal(
    JSON.parse(dlqMsg.Body).eventId,
    'dlq-test-event-001',
    'DLQ message preserves the original eventId',
  );

  // cleanup
  await sqs('DeleteMessage', { QueueUrl: dlqUrl, ReceiptHandle: dlqMsg.ReceiptHandle });
});
