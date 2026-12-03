import { URL } from 'node:url';

const routes = new Map<string, readonly string[]>([
  ['PaymentCaptured', ['svc-08']],
  ['PaymentFailed', ['svc-08']],
]);

export function queuesFor(type: string): string[] {
  const consumers = routes.get(type);
  if (!consumers) throw new Error('No local event route is configured.');
  return consumers.map((consumer) => `${consumer}-events`);
}

export function createLocalSqs(endpoint: string) {
  const url = new URL(endpoint);
  if (url.protocol !== 'http:' || !['localhost', '127.0.0.1', '[::1]', 'elasticmq', 'floci'].includes(url.hostname) ||
      url.href !== `${url.origin}/`) {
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
  const { type } = (event as { type?: string }) ?? {};
  const message = JSON.stringify(event);
  const copies = await Promise.allSettled(queuesFor(type ?? '').map(async (QueueName) => {
    const { QueueUrl } = await sqs('GetQueueUrl', { QueueName });
    const { MessageId } = await sqs('SendMessage', { QueueUrl, MessageBody: message });
    if (!MessageId) throw new Error('Local SQS did not acknowledge the copy.');
  }));
  if (copies.some(({ status }) => status === 'rejected')) throw new Error('Local event fan-out did not finish.');
}
