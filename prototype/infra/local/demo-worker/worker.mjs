import { readFile } from 'node:fs/promises';
import { URL } from 'node:url';
import { ConditionalCheckFailedException, DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, PutCommand } from '@aws-sdk/lib-dynamodb';
import { validatePayload } from '../../../packages/contracts/scripts/openapi.mjs';

export const receiptTable = 'demo-worker-receipts';
const schema = JSON.parse(await readFile(new URL('../../../packages/contracts/events/v1.schema.json', import.meta.url), 'utf8'));

export function createReceiptClient(endpoint) {
  const url = new URL(endpoint);
  if (url.protocol !== 'http:' || !['localhost', '127.0.0.1', '[::1]', 'dynamodb-local'].includes(url.hostname) ||
      url.href !== `${url.origin}/`) throw new Error('Demo worker requires a trusted DynamoDB Local origin.');
  return DynamoDBDocumentClient.from(new DynamoDBClient({
    endpoint: url.origin, region: 'us-east-1', maxAttempts: 1,
    credentials: { accessKeyId: 'LocalOnly', secretAccessKey: 'LocalOnlySecret' },
    requestHandler: { connectionTimeout: 1000, requestTimeout: 3000, throwOnRequestTimeout: true },
  }));
}

export async function receiveRideRequests(sqs, client, { wait = 2 } = {}) {
  const { QueueUrl } = await sqs('GetQueueUrl', { QueueName: 'demo-worker-events' });
  const { Messages = [] } = await sqs('ReceiveMessage', { QueueUrl, WaitTimeSeconds: wait, MaxNumberOfMessages: 10 });
  const accepted = [];
  let rejected = 0;
  for (const message of Messages) {
    let event;
    try {
      event = JSON.parse(message.Body);
    } catch {
      rejected++;
      continue;
    }
    if (!validatePayload(schema, event).valid || event.type !== 'RideRequested') {
      rejected++;
      continue;
    }

    const receipt = {
      event_id: event.eventId, correlationId: event.correlationId,
      requestId: event.data.requestId, recordedAt: new Date().toISOString(),
    };
    try {
      await client.send(new PutCommand({
        TableName: receiptTable, Item: receipt, ConditionExpression: 'attribute_not_exists(event_id)',
      }));
      accepted.push(receipt);
    } catch (error) {
      if (!(error instanceof ConditionalCheckFailedException)) throw error;
    }
    await sqs('DeleteMessage', { QueueUrl, ReceiptHandle: message.ReceiptHandle });
  }
  return { accepted, rejected };
}
