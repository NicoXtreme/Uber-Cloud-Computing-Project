/**
 * Shared helpers for ElasticMQ integration tests.
 * Tests require a live ElasticMQ instance at SQS_ENDPOINT (default http://127.0.0.1:9324).
 */
import { createLocalSqs } from '../../../infra/local/elasticmq/routing.mjs';

export const SQS_ENDPOINT = process.env.SQS_ENDPOINT ?? 'http://127.0.0.1:9324';
export const sqs = createLocalSqs(SQS_ENDPOINT);

/**
 * Receive up to `maxMessages` from a queue, waiting at most `waitSeconds` per poll.
 * Returns the raw SQS Message objects (Body, ReceiptHandle, MessageId, …).
 */
export async function drain(queueName, { maxMessages = 10, waitSeconds = 2 } = {}) {
  const { QueueUrl } = await sqs('GetQueueUrl', { QueueName: queueName });
  const collected = [];
  while (collected.length < maxMessages) {
    const remaining = maxMessages - collected.length;
    const { Messages = [] } = await sqs('ReceiveMessage', {
      QueueUrl,
      MaxNumberOfMessages: Math.min(remaining, 10),
      WaitTimeSeconds: waitSeconds,
    });
    if (Messages.length === 0) break;
    collected.push(...Messages);
  }
  return { QueueUrl, messages: collected };
}

/**
 * Delete a batch of messages returned by `drain`.
 */
export async function deleteAll(QueueUrl, messages) {
  for (const msg of messages) {
    await sqs('DeleteMessage', { QueueUrl, ReceiptHandle: msg.ReceiptHandle });
  }
}

/**
 * Purge a queue by receiving and deleting everything currently visible.
 * Uses short-polls (WaitTimeSeconds=0) to avoid slowing tests during setup.
 */
export async function purge(queueName) {
  const { QueueUrl } = await sqs('GetQueueUrl', { QueueName: queueName });
  let deleted = 0;
  for (;;) {
    const { Messages = [] } = await sqs('ReceiveMessage', {
      QueueUrl,
      MaxNumberOfMessages: 10,
      WaitTimeSeconds: 0,
    });
    if (Messages.length === 0) break;
    for (const msg of Messages) {
      await sqs('DeleteMessage', { QueueUrl, ReceiptHandle: msg.ReceiptHandle });
      deleted++;
    }
  }
  return deleted;
}

/**
 * Build a minimal valid event envelope for testing.
 */
export function makeEvent(type, source, data = {}, overrides = {}) {
  return {
    version: 1,
    eventId: `test-${type.toLowerCase()}-${Date.now()}`,
    correlationId: `corr-test-${Date.now()}`,
    occurredAt: new Date().toISOString(),
    type,
    source,
    data,
    ...overrides,
  };
}
