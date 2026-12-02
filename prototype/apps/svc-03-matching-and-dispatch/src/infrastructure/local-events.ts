import { createHash, randomUUID } from 'node:crypto';

export function buildRideMatchedEvent({ rideRequestId, riderId, driverId, offerId, correlationId, causationId, quoteId }: {
  rideRequestId: string; riderId: string; driverId: string; offerId: string; correlationId: string; causationId?: string; quoteId?: string;
}) {
  return {
    schemaVersion: '1.0',
    eventId: `evt_${randomUUID().replace(/-/g, '').slice(0, 16)}`,
    eventType: 'RideMatched',
    occurredAt: new Date().toISOString(),
    producer: 'svc-03',
    correlationId,
    ...(causationId ? { causationId } : {}),
    payload: {
      rideRequestId,
      tripId: `trip_${createHash('sha256').update(rideRequestId).digest('hex').slice(0, 16)}`,
      riderId,
      driverId,
      offerId,
      matchedAt: new Date().toISOString(),
      ...(quoteId ? { authorizedQuoteId: quoteId } : {}),
    },
  };
}

const routes = new Map([
  ['RideRequested', ['svc-03', 'svc-05', 'demo-worker']],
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
  if (url.protocol !== 'http:' || !['localhost', '127.0.0.1', '[::1]', 'elasticmq'].includes(url.hostname) || url.href !== `${url.origin}/`) {
    throw new Error('SQS_ENDPOINT must be a trusted local ElasticMQ origin.');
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

export async function publishLocalEvent(sqs: ReturnType<typeof createLocalSqs>, event: any) {
  const message = JSON.stringify(event);
  const copies = await Promise.allSettled(queuesFor(event.eventType ?? event.type).map(async (QueueName) => {
    const { QueueUrl } = await sqs('GetQueueUrl', { QueueName });
    const { MessageId } = await sqs('SendMessage', { QueueUrl, MessageBody: message });
    if (!MessageId) throw new Error('Local SQS did not acknowledge the copy.');
  }));
  if (copies.some(({ status }) => status === 'rejected')) throw new Error('Local event fan-out did not finish.');
}