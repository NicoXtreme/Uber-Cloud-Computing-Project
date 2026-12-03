import { URL } from 'node:url';

const routes = new Map([
  ['RideRequested', ['svc-03', 'svc-05', 'demo-worker']],
  ['RideCancelled', ['svc-08']],
  ['OfferRejected', ['svc-08']],
  ['RideMatched', ['svc-02', 'svc-04', 'svc-06', 'svc-08']],
  ['NoDriverFound', ['svc-02']],
  ['TripStarted', ['svc-08']],
  ['TripCompleted', ['svc-03', 'svc-06', 'svc-07', 'svc-08']],
  ['TripCancelled', ['svc-03', 'svc-06', 'svc-07', 'svc-08']],
  ['PaymentCaptured', ['svc-08']],
  ['PaymentFailed', ['svc-08']],
  ['SafetyIncidentReported', ['svc-01']],
  ['SafetyIncidentResolved', ['svc-08']],
]);

export function queuesFor(type) {
  const consumers = routes.get(type);
  if (!consumers) throw new Error('No local event route is configured.');
  return consumers.map((consumer) => `${consumer}-events`);
}

export function createLocalSqs(endpoint) {
  const url = new URL(endpoint);
  if (url.protocol !== 'http:' || !['localhost', '127.0.0.1', '[::1]', 'elasticmq', 'floci'].includes(url.hostname) ||
      url.href !== `${url.origin}/`) {
    throw new Error('SQS_ENDPOINT must be a trusted local SQS origin (ElasticMQ or Floci).');
  }

  return async (operation, input) => {
    const response = await globalThis.fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-amz-json-1.0', 'X-Amz-Target': `AmazonSQS.${operation}` },
      body: JSON.stringify(input),
      redirect: 'error',
      signal: globalThis.AbortSignal.timeout(7000),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`Local SQS operation failed with status ${response.status}.`);
    }
    const body = await response.text();
    return body ? JSON.parse(body) : {};
  };
}

export async function publishLocalEvent(sqs, event) {
  const message = JSON.stringify(event);
  const copies = await Promise.allSettled(queuesFor(event.type).map(async (QueueName) => {
    const { QueueUrl } = await sqs('GetQueueUrl', { QueueName });
    const { MessageId } = await sqs('SendMessage', { QueueUrl, MessageBody: message });
    if (!MessageId) throw new Error('Local SQS did not acknowledge the copy.');
  }));
  if (copies.some(({ status }) => status === 'rejected')) throw new Error('Local event fan-out did not finish.');
}
