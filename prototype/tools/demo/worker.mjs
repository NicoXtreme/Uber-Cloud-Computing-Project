// Demo worker for issue #13. Pulls RideRequested events from
// `demo-worker-events` via ElasticMQ and writes a one-line acknowledgement
// receipt per event. The orchestrator uses the receipt to correlate the
// DynamoDB record, the queue message and the worker confirmation.

import { appendFile } from 'node:fs/promises';
import { createLocalSqs } from '../../infra/local/elasticmq/routing.mjs';

const CONSUMER_ID = 'demo-worker';
const QUEUE_NAME = 'demo-worker-events';

export async function pollOne({ sqs, queueUrl }) {
  const { Messages } = await sqs('ReceiveMessage', {
    QueueUrl: queueUrl,
    MaxNumberOfMessages: 1,
    WaitTimeSeconds: 20,
  });
  return Messages?.[0] ?? null;
}

export async function recordReceipt({ receiptPath, event, receiveCount }) {
  const line = JSON.stringify({
    consumerId: CONSUMER_ID,
    receivedAt: new Date().toISOString(),
    receiveCount,
    eventId: event.eventId,
    type: event.type,
    correlationId: event.correlationId,
    requestId: event.data?.requestId,
    riderId: event.data?.riderId,
  }) + '\n';
  await appendFile(receiptPath, line);
}

export async function runWorker({ endpoint, receiptPath, stopAfter, signal }) {
  const sqs = createLocalSqs(endpoint);
  const { QueueUrl } = await sqs('GetQueueUrl', { QueueName: QUEUE_NAME });
  let handled = 0;
  while (!signal?.aborted && handled < stopAfter) {
    const message = await pollOne({ sqs, queueUrl: QueueUrl });
    if (!message) continue;
    let event;
    try {
      event = JSON.parse(message.Body);
    } catch {
      // Malformed envelope: drop it without blocking the queue.
      await sqs('DeleteMessage', { QueueUrl, ReceiptHandle: message.ReceiptHandle });
      continue;
    }
    if (event.type !== 'RideRequested') {
      await sqs('DeleteMessage', { QueueUrl, ReceiptHandle: message.ReceiptHandle });
      continue;
    }
    await recordReceipt({
      receiptPath,
      event,
      receiveCount: Number(message.Attributes?.ApproximateReceiveCount ?? '1'),
    });
    await sqs('DeleteMessage', { QueueUrl, ReceiptHandle: message.ReceiptHandle });
    handled += 1;
  }
  return handled;
}
