// Shared SQS routing used by every service in the cluster.
// In the cloud (SQS_ENDPOINT unset or an *.amazonaws.com URL) it talks to real
// AWS SQS via the SDK. Locally, point SQS_ENDPOINT at the elasticmq origin and
// it signs with dummy credentials.

import {
  SQSClient,
  GetQueueUrlCommand,
  SendMessageCommand,
  ReceiveMessageCommand,
  DeleteMessageCommand,
  ListQueuesCommand,
} from '@aws-sdk/client-sqs';

const routes = new Map([
  ['RideRequested', ['svc-03', 'svc-05', 'demo-worker']],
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
  if (!consumers) throw new Error('No event route is configured for ' + type);
  return consumers.map((consumer) => `${consumer}-events`);
}

export function createLocalSqs(endpoint) {
  const config = { region: process.env.AWS_REGION ?? 'us-east-1' };
  const isLocal = endpoint && !/\.amazonaws\.com\b/.test(endpoint);
  if (isLocal) {
    const url = new URL(endpoint);
    config.endpoint = url.origin;
    config.credentials = { accessKeyId: 'LocalOnly', secretAccessKey: 'LocalOnlySecret' };
  }
  const client = new SQSClient(config);
  const factory = {
    GetQueueUrl: GetQueueUrlCommand,
    SendMessage: SendMessageCommand,
    ReceiveMessage: ReceiveMessageCommand,
    DeleteMessage: DeleteMessageCommand,
    ListQueues: ListQueuesCommand,
  };
  return async (operation, input) => {
    const Command = factory[operation];
    if (!Command) throw new Error('Unsupported SQS operation: ' + operation);
    return await client.send(new Command(input));
  };
}

export async function publishLocalEvent(sqs, event) {
  const { eventType, type } = event ?? {};
  const message = JSON.stringify(event);
  const copies = await Promise.allSettled(queuesFor(eventType ?? type ?? '').map(async (QueueName) => {
    const { QueueUrl } = await sqs('GetQueueUrl', { QueueName });
    const { MessageId } = await sqs('SendMessage', { QueueUrl, MessageBody: message });
    if (!MessageId) throw new Error('SQS did not acknowledge the copy.');
  }));
  if (copies.some(({ status }) => status === 'rejected')) throw new Error('Event fan-out did not finish.');
}
