import { randomUUID } from 'node:crypto';

export function buildRideMatchedEvent({ rideRequestId, riderId, driverId, correlationId }: {
  rideRequestId: string; riderId: string; driverId: string; offerId: string; correlationId: string; causationId?: string; quoteId?: string;
}) {
  return {
    version: 1,
    eventId: randomUUID(),
    correlationId,
    occurredAt: new Date().toISOString(),
    type: 'RideMatched',
    source: 'svc-03',
    data: {
      requestId: rideRequestId,
      riderId,
      driverId,
    },
  };
}

const routes = new Map([
  ['RideRequested', ['svc-03', 'svc-05', 'demo-worker']],
  ['OfferRejected', ['svc-08']],
  ['RideMatched', ['svc-02', 'svc-04', 'svc-06', 'svc-08']],
  ['NoDriverFound', ['svc-02']],
]);

export function queuesFor(type: string) {
  const consumers = routes.get(type);
  if (!consumers) throw new Error(`No local event route for ${type}`);
  return consumers.map((consumer) => `${consumer}-events`);
}

export function createLocalSqs(endpoint: string) {
  const url = new URL(endpoint);
  if (url.protocol !== 'http:' || !['localhost', '127.0.0.1', '[::1]', 'elasticmq', 'floci'].includes(url.hostname) || url.href !== `${url.origin}/`) {
    throw new Error('SQS_ENDPOINT must be a trusted local SQS origin (ElasticMQ or Floci).');
  }
  return async (operation: string, input: unknown) => {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-amz-json-1.0', 'X-Amz-Target': `AmazonSQS.${operation}` },
      body: JSON.stringify(input),
      signal: AbortSignal.timeout(7000),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`Local SQS operation failed with status ${response.status}.`);
    }
    const body = await response.text();
    return body ? JSON.parse(body) : {};
  };
}

export async function publishLocalEvent(sqs: ReturnType<typeof createLocalSqs>, event: unknown) {
  const { eventType, type } = (event as { eventType?: string; type?: string }) ?? {};
  const message = JSON.stringify(event);
  const copies = await Promise.allSettled(queuesFor(eventType ?? type ?? '').map(async (QueueName) => {
    const { QueueUrl } = await sqs('GetQueueUrl', { QueueName });
    const { MessageId } = await sqs('SendMessage', { QueueUrl, MessageBody: message });
    if (!MessageId) throw new Error('Local SQS did not acknowledge the copy.');
  }));
  if (copies.some(({ status }) => status === 'rejected')) throw new Error('Local event fan-out did not finish.');
}
