import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';

export const tripTable = 'svc-04-trips';
export const tripTelemetryTable = 'svc-04-trip-telemetry';

const localHosts = ['localhost', '127.0.0.1', '[::1]', 'd4-dynamodb', 'dynamodb-local'];

export function createTripDocumentClient(
  endpoint = process.env.SVC_04_DYNAMODB_ENDPOINT,
): DynamoDBDocumentClient {
  if (!endpoint) {
    return DynamoDBDocumentClient.from(new DynamoDBClient({ region: process.env.AWS_REGION ?? 'us-east-1' }));
  }
  const url = new URL(endpoint);
  if (
    url.protocol !== 'http:' ||
    !localHosts.includes(url.hostname) ||
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    url.search ||
    url.hash
  ) {
    throw new Error('SVC_04_DYNAMODB_ENDPOINT must be a local DynamoDB HTTP origin.');
  }

  const client = new DynamoDBClient({
    endpoint: url.origin,
    region: 'us-east-1',
    credentials: { accessKeyId: 'LocalOnly', secretAccessKey: 'LocalOnlySecret' },
    maxAttempts: 1,
    requestHandler: {
      connectionTimeout: 1000,
      requestTimeout: 3000,
      throwOnRequestTimeout: true,
    },
  });
  return DynamoDBDocumentClient.from(client);
}
