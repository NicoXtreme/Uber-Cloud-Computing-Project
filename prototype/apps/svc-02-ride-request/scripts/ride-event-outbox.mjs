import { ScanCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { publishLocalEvent } from '../../../infra/local/elasticmq/routing.mjs';

// Kept in sync with rideRequestTable in src/infrastructure/dynamodb-ride-request-repository.ts.
// Hardcoded here so this module does not depend on the TS build output (dist/).
const rideRequestTable = 'svc-02-ride-requests';

export async function publishPendingRideEvents(client, sqs) {
  let cursor;
  let published = 0;
  let deferred = 0;
  do {
    const page = await client.send(new ScanCommand({
      TableName: rideRequestTable,
      FilterExpression: 'attribute_exists(outboxEvent) AND attribute_not_exists(outboxPublishedAt)',
      ProjectionExpression: 'request_id, outboxEvent',
      ExclusiveStartKey: cursor,
      Limit: 50,
    }));
    for (const { request_id, outboxEvent } of page.Items ?? []) {
      try {
        await publishLocalEvent(sqs, outboxEvent);
        await client.send(new UpdateCommand({
          TableName: rideRequestTable,
          Key: { request_id },
          UpdateExpression: 'SET outboxPublishedAt = :published',
          ConditionExpression: 'outboxEvent.eventId = :event AND attribute_not_exists(outboxPublishedAt)',
          ExpressionAttributeValues: { ':published': new Date().toISOString(), ':event': outboxEvent.eventId },
        }));
        published++;
      } catch {
        // A failed or partially acknowledged fan-out stays eligible for the next sweep.
        deferred++;
      }
    }
    cursor = page.LastEvaluatedKey;
  } while (cursor);
  return { published, deferred };
}
