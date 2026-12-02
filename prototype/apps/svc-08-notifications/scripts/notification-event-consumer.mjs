import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { URL } from 'node:url';
import { validatePayload } from '../../../packages/contracts/scripts/openapi.mjs';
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

export async function applyNotificationEvent(event, dependencies) {
  const templateId = templates.get(event?.type);
  if (!validatePayload(schema, event).valid) return 'invalid';
  if (!templateId) return 'ignored';
  const recipientId = event.data.riderId;
  for (const channel of channels) {
    const id = createHash('sha256').update(JSON.stringify([event.eventId, recipientId, channel])).digest('hex');
    const request = { id, recipientId, type: event.type, channel, templateId, correlationId: event.correlationId };
    try {
      await deliverNotification(request, dependencies);
    } catch (error) {
      if (error.code !== 'conflict') throw error;
      const existing = await dependencies.logs.findById({ recipientId }, id);
      if (!existing || existing.status === 'pending' || existing.type !== event.type || existing.channel !== channel ||
          existing.correlationId !== event.correlationId || existing.templateId !== templateId) throw error;
    }
  }
  return 'processed';
}

export async function pollNotificationEvents(sqs, dependencies) {
  const { QueueUrl } = await sqs('GetQueueUrl', { QueueName: 'svc-08-events' });
  const { Messages = [] } = await sqs('ReceiveMessage', { QueueUrl, WaitTimeSeconds: 2, MaxNumberOfMessages: 10 });
  for (const { Body, ReceiptHandle } of Messages) {
    let event;
    try {
      event = JSON.parse(Body);
    } catch {
      continue;
    }
    if (await applyNotificationEvent(event, dependencies) === 'invalid') continue;
    await sqs('DeleteMessage', { QueueUrl, ReceiptHandle });
  }
}
