import { ScanCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { publishLocalEvent } from '../../../infra/local/elasticmq/routing.mjs';
import { tripTable } from '../dist/infrastructure/dynamodb.js';

export async function publishPendingTripEvents(client, sqs) {
  let cursor;
  let published = 0;
  let deferred = 0;
  do {
    const page = await client.send(new ScanCommand({
      TableName: tripTable,
      FilterExpression: 'attribute_exists(outboxEvent) AND attribute_not_exists(outboxPublishedAt)',
      ProjectionExpression: 'trip_id, outboxEvent',
      ExclusiveStartKey: cursor,
      Limit: 50,
    }));
    for (const { trip_id, outboxEvent } of page.Items ?? []) {
      try {
        await publishLocalEvent(sqs, outboxEvent);
        await client.send(new UpdateCommand({
          TableName: tripTable,
          Key: { trip_id },
          UpdateExpression: 'SET outboxPublishedAt = :published',
          ConditionExpression: 'outboxEvent.eventId = :event AND attribute_not_exists(outboxPublishedAt)',
          ExpressionAttributeValues: {
            ':published': new Date().toISOString(),
            ':event': outboxEvent.eventId,
          },
        }));
        published += 1;
      } catch {
        deferred += 1;
      }
    }
    cursor = page.LastEvaluatedKey;
  } while (cursor);
  return { published, deferred };
}
