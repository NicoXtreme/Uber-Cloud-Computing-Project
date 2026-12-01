import { ConditionalCheckFailedException } from '@aws-sdk/client-dynamodb';
import { PutCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { resourceId, TripDomainError } from '../domain/trip.js';
import type { TripLocation, TripRoutePage } from '../domain/trip-telemetry.js';
import { restoreTripLocation } from '../domain/trip-telemetry.js';
import { TripRepositoryError } from '../domain/trip-repository.js';
import { tripTelemetryTable } from './dynamodb.js';

type DocumentSender = Pick<DynamoDBDocumentClient, 'send'>;
type TelemetryKey = Readonly<{ trip_id: string; timestamp: number }>;

function decodeCursor(cursor: string, tripId: string): TelemetryKey {
  try {
    if (!/^[A-Za-z0-9_-]{1,2048}$/.test(cursor)) throw new Error('Malformed cursor');
    const key: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    if (
      typeof key !== 'object' || key === null ||
      !('trip_id' in key) || key.trip_id !== tripId ||
      !('timestamp' in key) || typeof key.timestamp !== 'number' || !Number.isSafeInteger(key.timestamp)
    ) {
      throw new Error('Invalid cursor key');
    }
    return { trip_id: tripId, timestamp: key.timestamp };
  } catch {
    throw new TripDomainError('The route cursor is invalid for this trip.');
  }
}

function fromItem(item: Record<string, unknown>, tripId: string) {
  if (item.trip_id !== tripId || typeof item.timestamp !== 'number') {
    throw new TripDomainError('The stored trip location has an invalid key.');
  }
  const location = restoreTripLocation(item);
  if (Date.parse(location.recordedAt) !== item.timestamp) {
    throw new TripDomainError('The stored trip location timestamp does not match its key.');
  }
  return location;
}

export class DynamoDbTripTelemetryRepository {
  constructor(private readonly client: DocumentSender) {}

  async record(tripId: string, location: TripLocation): Promise<void> {
    resourceId(tripId, 'tripId');
    const validLocation = restoreTripLocation(location);
    const timestamp = Date.parse(validLocation.recordedAt);
    try {
      await this.client.send(new PutCommand({
        TableName: tripTelemetryTable,
        Item: { trip_id: tripId, timestamp, ...validLocation },
        ConditionExpression: 'attribute_not_exists(trip_id) AND attribute_not_exists(#timestamp)',
        ExpressionAttributeNames: { '#timestamp': 'timestamp' },
      }));
    } catch (cause) {
      if (cause instanceof ConditionalCheckFailedException) {
        throw new TripRepositoryError('conflict', 'A location already exists for this trip timestamp.', { cause });
      }
      throw new TripRepositoryError('storage_failure', 'Could not store the trip location.', { cause });
    }
  }

  async latest(tripId: string): Promise<TripLocation | null> {
    resourceId(tripId, 'tripId');
    try {
      const { Items = [] } = await this.client.send(new QueryCommand({
        TableName: tripTelemetryTable,
        KeyConditionExpression: 'trip_id = :trip',
        ExpressionAttributeValues: { ':trip': tripId },
        ScanIndexForward: false,
        Limit: 1,
      }));
      return Items.length === 0 ? null : fromItem(Items[0], tripId);
    } catch (cause) {
      throw new TripRepositoryError('storage_failure', 'Could not load the latest trip location.', { cause });
    }
  }

  async route(
    tripId: string,
    { limit, cursor }: Readonly<{ limit: number; cursor?: string }>,
  ): Promise<TripRoutePage> {
    resourceId(tripId, 'tripId');
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
      throw new TripDomainError('The route limit must be between 1 and 100.');
    }
    const start = cursor === undefined ? undefined : decodeCursor(cursor, tripId);
    try {
      const { Items = [], LastEvaluatedKey } = await this.client.send(new QueryCommand({
        TableName: tripTelemetryTable,
        KeyConditionExpression: 'trip_id = :trip',
        ExpressionAttributeValues: { ':trip': tripId },
        ScanIndexForward: true,
        Limit: limit,
        ...(start ? { ExclusiveStartKey: start } : {}),
      }));
      return {
        items: Items.map((item) => fromItem(item, tripId)),
        nextCursor: LastEvaluatedKey
          ? Buffer.from(JSON.stringify(LastEvaluatedKey)).toString('base64url')
          : null,
      };
    } catch (cause) {
      throw new TripRepositoryError('storage_failure', 'Could not query the trip route.', { cause });
    }
  }
}
