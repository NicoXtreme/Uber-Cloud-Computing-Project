import console from 'node:console';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { setTimeout } from 'node:timers/promises';
import { URL } from 'node:url';
import { validatePayload } from '../../../packages/contracts/scripts/openapi.mjs';
import {
  createConsumerEventKey,
  InvalidMessageError,
  processMessage,
} from '../../../packages/messaging/dist/index.js';
import { deliverNotification } from '../dist/application/deliver-notification.js';

const CONSUMER_ID = 'svc-08-notifications';
const QUEUE_NAME = 'svc-08-events';
const DLQ_NAME = 'svc-08-dlq';

const schema = JSON.parse(
  await readFile(new URL('../../../packages/contracts/events/v1.schema.json', import.meta.url), 'utf8'),
);

const templates = new Map([
  ['RideMatched', 'ride-matched-v1'],
  ['TripStarted', 'trip-started-v1'],
  ['TripCompleted', 'trip-completed-v1'],
  ['TripCancelled', 'trip-cancelled-v1'],
  ['PaymentCaptured', 'payment-captured-v1'],
  ['PaymentFailed', 'payment-failed-v1'],
]);

const channels = ['email', 'sms', 'push'];

/** Returns 'delivered' | 'failed' or undefined when the record is not in a terminal state. */
function terminalStatus(record, request) {
  if (
    !record ||
    record.status === 'pending' ||
    record.type !== request.type ||
    record.channel !== request.channel ||
    record.correlationId !== request.correlationId ||
    record.templateId !== request.templateId
  ) {
    return undefined;
  }
  return record.status;
}

/**
 * Applies a single notification event: validates the schema, looks up the template,
 * and calls deliverNotification for each channel the recipient has enabled.
 *
 * Returns 'processed' (at least one delivery attempted) or 'failed' (all attempted
 * deliveries stored a failed status). Throws InvalidMessageError for events that
 * should be dead-lettered — invalid schema or unknown type.
 */
export async function applyNotificationEvent(event, dependencies) {
  if (!validatePayload(schema, event).valid) {
    throw new InvalidMessageError('Event failed schema validation and cannot be processed.');
  }
  if (event.type === 'RideCancelled' || event.type === 'OfferRejected') return 'processed';

  const templateId = templates.get(event?.type);
  if (!templateId) {
    throw new InvalidMessageError(`Event type "${event?.type}" has no notification template and cannot be processed.`);
  }

  const recipientId = event.data.riderId;
  let failed = false;

  for (const channel of channels) {
    const id = createHash('sha256')
      .update(JSON.stringify([event.eventId, recipientId, channel]))
      .digest('hex');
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

/**
 * Creates an SQS MessageTransport adapter from the local sqs helper.
 * processMessage calls these to acknowledge, dead-letter or reschedule.
 */
function createTransport(sqs) {
  return {
    async acknowledge(queueUrl, receiptHandle) {
      await sqs('DeleteMessage', { QueueUrl: queueUrl, ReceiptHandle: receiptHandle });
    },
    async changeVisibility(queueUrl, receiptHandle, seconds) {
      await sqs('ChangeMessageVisibility', {
        QueueUrl: queueUrl,
        ReceiptHandle: receiptHandle,
        VisibilityTimeout: seconds,
      });
    },
    async sendToDeadLetterQueue(dlqUrl, body) {
      await sqs('SendMessage', { QueueUrl: dlqUrl, MessageBody: body });
    },
  };
}

/**
 * Processes one batch of messages from svc-08-events.
 * Each message is routed through processMessage which handles idempotency,
 * transient retry backoff, and dead-lettering.
 */
export async function pollNotificationEvents(sqs, dependencies, idempotencyStore, journal) {
  const { QueueUrl } = await sqs('GetQueueUrl', { QueueName: QUEUE_NAME });
  const { QueueUrl: dlqUrl } = await sqs('GetQueueUrl', { QueueName: DLQ_NAME });

  const { Messages = [] } = await sqs('ReceiveMessage', {
    QueueUrl,
    WaitTimeSeconds: 2,
    MaxNumberOfMessages: 10,
    AttributeNames: ['ApproximateReceiveCount'],
  });

  const transport = createTransport(sqs);

  for (const { Body, ReceiptHandle, Attributes } of Messages) {
    const receiveCount = Number(Attributes?.ApproximateReceiveCount ?? 1);
    await processMessage({
      consumerId: CONSUMER_ID,
      queueUrl: QueueUrl,
      deadLetterQueueUrl: dlqUrl,
      delivery: { body: Body, receiptHandle: ReceiptHandle, receiveCount },
      transport,
      idempotencyStore,
      parse: (body) => JSON.parse(body),
      eventId: (event) => {
        if (!event?.eventId || typeof event.eventId !== 'string') {
          throw new InvalidMessageError('Event is missing a valid eventId.');
        }
        return createConsumerEventKey(CONSUMER_ID, event.eventId);
      },
      handle: async (event) => {
        await applyNotificationEvent(event, dependencies);
        journal?.record(event);
      },
    });
  }
}

/**
 * Starts a continuous poll loop. Returns a stop function.
 * Inject idempotencyStore to override the in-memory default (useful in tests).
 */
export function startNotificationConsumer({
  sqs,
  dependencies,
  idempotencyStore,
  journal,
  pollIntervalMs = 500,
  logger = console,
}) {
  let stopped = false;

  async function loop() {
    while (!stopped) {
      try {
        await pollNotificationEvents(sqs, dependencies, idempotencyStore, journal);
      } catch (error) {
        logger.error?.('svc-08 notification consumer poll failed', error);
        await setTimeout(pollIntervalMs);
      }
    }
  }

  const running = loop();
  return async function stop() {
    stopped = true;
    try { await running; } catch { /* already logged inside */ }
  };
}
