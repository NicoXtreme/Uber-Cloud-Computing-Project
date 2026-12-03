import { randomUUID } from 'node:crypto';
import {
  SQSClient,
  GetQueueUrlCommand,
  SendMessageCommand,
  ReceiveMessageCommand,
  DeleteMessageCommand,
  ListQueuesCommand,
} from '@aws-sdk/client-sqs';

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
    data: { requestId: rideRequestId, riderId, driverId },
  };
}

const routes = new Map<string, string[]>([
  ['RideRequested', ['svc-03', 'svc-05', 'demo-worker']],
  ['RideMatched', ['svc-02', 'svc-04', 'svc-06', 'svc-08']],
  ['NoDriverFound', ['svc-02']],
]);

export function queuesFor(type: string): string[] {
  const consumers = routes.get(type);
  if (!consumers) throw new Error(`No event route for ${type}`);
  return consumers.map((consumer) => `${consumer}-events`);
}

// Returns a shim that mimics the previous createLocalSqs() call signature
// `(operation, input) => Promise<any>`, but delegates to the real AWS SQS SDK.
// `endpoint` is ignored in cloud; it only matters when running locally against
// elasticmq, in which case we point the SDK at that host.
export function createLocalSqs(endpoint?: string) {
  const config: any = { region: process.env.AWS_REGION ?? 'us-east-1' };
  if (endpoint && !/\.amazonaws\.com\b/.test(endpoint)) {
    const url = new URL(endpoint);
    config.endpoint = url.origin;
    config.credentials = { accessKeyId: 'LocalOnly', secretAccessKey: 'LocalOnlySecret' };
  }
  const client = new SQSClient(config);
  type Op = 'GetQueueUrl' | 'SendMessage' | 'ReceiveMessage' | 'DeleteMessage' | 'ListQueues';
  const factory: Record<Op, any> = {
    GetQueueUrl: GetQueueUrlCommand,
    SendMessage: SendMessageCommand,
    ReceiveMessage: ReceiveMessageCommand,
    DeleteMessage: DeleteMessageCommand,
    ListQueues: ListQueuesCommand,
  };
  return async (operation: string, input: unknown): Promise<any> => {
    const Command = factory[operation as Op];
    if (!Command) throw new Error(`Unsupported SQS operation: ${operation}`);
    return await client.send(new Command(input as any));
  };
}

export async function publishLocalEvent(sqs: ReturnType<typeof createLocalSqs>, event: unknown) {
  const { eventType, type } = (event as { eventType?: string; type?: string }) ?? {};
  const message = JSON.stringify(event);
  const copies = await Promise.allSettled(queuesFor(eventType ?? type ?? '').map(async (QueueName) => {
    const { QueueUrl } = await sqs('GetQueueUrl', { QueueName });
    const { MessageId } = await sqs('SendMessage', { QueueUrl, MessageBody: message });
    if (!MessageId) throw new Error('SQS did not acknowledge the copy.');
  }));
  if (copies.some(({ status }) => status === 'rejected')) throw new Error('Event fan-out did not finish.');
}
