import { ScanCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { publishLocalEvent } from '../../../infra/local/elasticmq/routing.mjs';
import { rideRequestTable } from '../dist/infrastructure/dynamodb-ride-request-repository.js';

export async function publishPendingRideEvents(client, sqs) {
  const requested = await publishPending(client, sqs, 'outboxEvent', 'outboxPublishedAt');
  const cancelled = await publishPending(client, sqs, 'cancellationEvent', 'cancellationPublishedAt');
  return { published: requested.published + cancelled.published, deferred: requested.deferred + cancelled.deferred };
}

async function publishPending(client, sqs, eventAttribute, publishedAttribute) {
  let cursor;
  let published = 0;
  let deferred = 0;
  do {
    const page = await client.send(new ScanCommand({
      TableName: rideRequestTable,
      FilterExpression: `attribute_exists(${eventAttribute}) AND attribute_not_exists(${publishedAttribute})`,
      ProjectionExpression: `request_id, ${eventAttribute}`,
      ExclusiveStartKey: cursor,
      Limit: 50,
    }));
    for (const item of page.Items ?? []) {
      const event = item[eventAttribute];
      try {
        await publishLocalEvent(sqs, event);
        await client.send(new UpdateCommand({
          TableName: rideRequestTable,
          Key: { request_id: item.request_id },
          UpdateExpression: `SET ${publishedAttribute} = :published`,
          ConditionExpression: `${eventAttribute}.eventId = :event AND attribute_not_exists(${publishedAttribute})`,
          ExpressionAttributeValues: { ':published': new Date().toISOString(), ':event': event.eventId },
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
