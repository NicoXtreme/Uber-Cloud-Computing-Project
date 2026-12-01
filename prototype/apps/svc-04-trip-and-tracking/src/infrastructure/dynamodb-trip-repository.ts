import { ConditionalCheckFailedException } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, PutCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import {
  createTrip, nonNegativeInteger, resourceId, restoreTrip, transitionTrip,
} from '../domain/trip.js';
import type { Coordinate, NewTrip, TripState, TripTransition } from '../domain/trip.js';
import { TripRepositoryError } from '../domain/trip-repository.js';
import type { TripRepository } from '../domain/trip-repository.js';
import { tripTable } from './dynamodb.js';

type DocumentSender = Pick<DynamoDBDocumentClient, 'send'>;

export class DynamoDbTripRepository implements TripRepository {
  constructor(private readonly client: DocumentSender) {}

  async create(input: NewTrip, now?: Date): Promise<TripState> {
    const trip = createTrip(input, now);
    const { id, ...attributes } = trip;
    try {
      await this.client.send(new PutCommand({
        TableName: tripTable,
        Item: { trip_id: id, ...attributes },
        ConditionExpression: 'attribute_not_exists(trip_id)',
      }));
      return trip;
    } catch (cause) {
      if (cause instanceof ConditionalCheckFailedException) {
        throw new TripRepositoryError('already_exists', 'The trip already exists.', { cause });
      }
      throw new TripRepositoryError('storage_failure', 'Could not store the trip.', { cause });
    }
  }

  async findById(tripId: string): Promise<TripState | null> {
    resourceId(tripId, 'tripId');
    try {
      const { Item } = await this.client.send(new GetCommand({
        TableName: tripTable,
        Key: { trip_id: tripId },
        ConsistentRead: true,
      }));
      if (!Item) return null;
      return restoreTrip({ ...Item, id: Item.trip_id });
    } catch (cause) {
      throw new TripRepositoryError('storage_failure', 'Could not load the trip.', { cause });
    }
  }

  async transition(
    tripId: string,
    expectedRevision: number,
    change: TripTransition,
    now?: Date,
  ): Promise<TripState> {
    resourceId(tripId, 'tripId');
    nonNegativeInteger(expectedRevision, 'expectedRevision');

    const current = await this.findById(tripId);
    if (!current) {
      throw new TripRepositoryError('not_found', 'The trip does not exist.');
    }
    if (current.revision !== expectedRevision) {
      throw new TripRepositoryError('conflict', 'The trip changed since it was read.');
    }

    const next = transitionTrip(current, change, now);
    return this.saveTransition(current, next);
  }

  private async saveTransition(current: TripState, next: TripState): Promise<TripState> {
    const assignments = ['#status = :next', 'revision = :revision', 'updatedAt = :updatedAt'];
    const values: Record<string, string | number | Coordinate> = {
      ':expected': current.revision,
      ':current': current.status,
      ':next': next.status,
      ':revision': next.revision,
      ':updatedAt': next.updatedAt,
    };

    if (
      next.destination.latitude !== current.destination.latitude ||
      next.destination.longitude !== current.destination.longitude
    ) {
      assignments.push('destination = :destination');
      values[':destination'] = next.destination;
    }

    if (next.cancellationReason !== undefined) {
      assignments.push('cancellationReason = :cancellationReason');
      values[':cancellationReason'] = next.cancellationReason;
    }

    try {
      await this.client.send(new UpdateCommand({
        TableName: tripTable,
        Key: { trip_id: current.id },
        ConditionExpression: 'attribute_exists(trip_id) AND revision = :expected AND #status = :current',
        UpdateExpression: `SET ${assignments.join(', ')}`,
        ExpressionAttributeNames: { '#status': 'status' },
        ExpressionAttributeValues: values,
      }));
      return next;
    } catch (cause) {
      if (cause instanceof ConditionalCheckFailedException) {
        throw new TripRepositoryError('conflict', 'The trip changed since it was read.', { cause });
      }
      throw new TripRepositoryError('storage_failure', 'Could not update the trip.', { cause });
    }
  }
}
