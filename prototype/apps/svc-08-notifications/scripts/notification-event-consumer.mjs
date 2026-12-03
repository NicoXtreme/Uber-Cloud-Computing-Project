import console from 'node:console';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { setTimeout } from 'node:timers/promises';
import { URL } from 'node:url';
import { validatePayload } from '../../../packages/contracts/scripts/openapi.mjs';
import { retryVisibilityTimeout } from '../../../packages/messaging/dist/index.js';
import { deliverNotification } from '../dist/application/deliver-notification.js';

const schema = JSON.parse(await readFile(new URL('../../../packages/contracts/events/v1.schema.json', import.meta.url), 'utf8'));
const templates = new Map([
  ['RideMatched', 'ride-matched-v1'],
  ['TripStarted', 'trip-started-v1'],
  ['TripCompleted', 'trip-completed-v1'],
  ['TripCancelled', 'trip-cancelled-v1'],
  ['PaymentCaptured', 'payment-captured-v1'],
  ['PaymentFailed', 'payment-failed-v1'],
]);
const channels = ['email', 'sms', 'push'];

function terminalStatus(record, request) {
  if (!record || record.status === 'pending' || record.type !== request.type ||
      record.channel !== request.channel || record.correlationId !== request.correlationId ||
      record.templateId !== request.templateId) return undefined;
  return record.status;
}

export async function applyNotificationEvent(event, dependencies) {
  const templateId = templates.get(event?.type);
  if (!validatePayload(schema, event).valid) return 'invalid';
  if (!templateId) return 'ignored';
  const recipientId = event.data.riderId;
  let failed = false;
  for (const channel of channels) {
    const id = createHash('sha256').update(JSON.stringify([event.eventId, recipientId, channel])).digest('hex');
    const request = { id, recipientId, type: event.type, channel, templateId, correlationId: event.correlationId };
    const access = { recipientId };
    const prior = await dependencies.logs.findById(access, id);
    if (prior) {
      const status = terminalStatus(prior, request);
      if (!status) throw new Error('Notification delivery has not safely completed.');
      failed ||= status === 'failed';
      continue;
    }
    try {
      const result = await deliverNotification(request, dependencies);
      failed ||= result.status === 'failed';
    } catch (error) {
      if (error.code !== 'conflict') throw error;
      const status = terminalStatus(await dependencies.logs.findById(access, id), request);
      if (!status) throw error;
      failed ||= status === 'failed';
    }
  }
  return failed ? 'failed' : 'processed';
}

export async function pollNotificationEvents(sqs, dependencies) {
  const { QueueUrl } = await sqs('GetQueueUrl', { QueueName: 'svc-08-events' });
  const { Messages = [] } = await sqs('ReceiveMessage', {
    QueueUrl, WaitTimeSeconds: 2, MaxNumberOfMessages: 10, AttributeNames: ['ApproximateReceiveCount'],
  });
  for (const { Body, ReceiptHandle, Attributes } of Messages) {
    let event;
    try {
      event = JSON.parse(Body);
    } catch {
      continue;
    }
    let result;
    try {
      result = await applyNotificationEvent(event, dependencies);
    } catch {
      // Leave transient failures eligible for broker-managed redelivery.
      result = 'retry';
    }
    if (result === 'processed' || result === 'ignored') {
      await sqs('DeleteMessage', { QueueUrl, ReceiptHandle });
      continue;
    }
    const receiveCount = Number(Attributes?.ApproximateReceiveCount ?? 1);
    await sqs('ChangeMessageVisibility', {
      QueueUrl, ReceiptHandle, VisibilityTimeout: retryVisibilityTimeout(receiveCount),
    });
  }
}

export function startNotificationConsumer({
  sqs, dependencies, queueName = 'svc-08-events', pollIntervalMs = 500, logger = console,
}) {
  let stopped = false;
  let queueUrl;

  async function loop() {
    while (!stopped) {
      try {
        if (!queueUrl) {
          const { QueueUrl } = await sqs('GetQueueUrl', { QueueName: queueName });
          queueUrl = QueueUrl;
        }
        const { Messages = [] } = await sqs('ReceiveMessage', {
          QueueUrl: queueUrl, WaitTimeSeconds: 2, MaxNumberOfMessages: 10, AttributeNames: ['ApproximateReceiveCount'],
        });
        for (const { Body, ReceiptHandle, Attributes } of Messages) {
          if (stopped) break;
          let event;
          try {
            event = JSON.parse(Body);
          } catch {
            await sqs('DeleteMessage', { QueueUrl: queueUrl, ReceiptHandle });
            continue;
          }
          let result;
          try {
            result = await applyNotificationEvent(event, dependencies);
          } catch (error) {
            logger.error?.('svc-08 notification consumer failed to process event', error);
            result = 'retry';
          }
          if (result === 'processed' || result === 'ignored') {
            await sqs('DeleteMessage', { QueueUrl: queueUrl, ReceiptHandle });
            continue;
          }
          const receiveCount = Number(Attributes?.ApproximateReceiveCount ?? 1);
          await sqs('ChangeMessageVisibility', {
            QueueUrl: queueUrl, ReceiptHandle, VisibilityTimeout: retryVisibilityTimeout(receiveCount),
          });
        }
      } catch (error) {
        logger.error?.('svc-08 notification consumer poll failed', error);
        queueUrl = undefined;
        await setTimeout(pollIntervalMs);
      }
    }
  }

  const running = loop();
  return async function stop() {
    stopped = true;
    try { await running; } catch { /* logged inside */ }
  };
}
