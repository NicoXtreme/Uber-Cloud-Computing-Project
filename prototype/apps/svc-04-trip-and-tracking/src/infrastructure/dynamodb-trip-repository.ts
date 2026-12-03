import { randomUUID } from 'node:crypto';
import { ConditionalCheckFailedException } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, PutCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import {
  createTrip, nonNegativeInteger, resourceId, restoreTrip, transitionTrip,
} from '../domain/trip.js';
import type { NewTrip, TripState, TripTransition } from '../domain/trip.js';
import { TripRepositoryError } from '../domain/trip-repository.js';
import type { TripRepository } from '../domain/trip-repository.js';
import { tripTable } from './dynamodb.js';

type DocumentSender = Pick<DynamoDBDocumentClient, 'send'>;

function tripLifecycleEvent(
  type: 'TripStarted' | 'TripCompleted' | 'TripCancelled',
  trip: TripState,
  correlationId: string,
) {
  const requestId = trip.rideRequestId;
  if (!requestId) return undefined;
  const data: Record<string, unknown> = {
    tripId: trip.id,
    requestId,
    riderId: trip.riderId,
    driverId: trip.driverId,
  };
  if (type === 'TripStarted') {
    data.startedAt = trip.updatedAt;
  } else if (type === 'TripCompleted') {
    data.completedAt = trip.updatedAt;
    data.distanceMeters = 0;
    data.durationSeconds = Math.max(
      0,
      Math.floor((Date.parse(trip.updatedAt) - Date.parse(trip.createdAt)) / 1000),
    );
  } else {
    data.cancelledAt = trip.updatedAt;
    data.cancelledBy = 'system';
    if (trip.cancellationReason !== undefined) data.reason = trip.cancellationReason;
  }
  return {
    version: 1,
    type,
    source: 'svc-04',
    eventId: randomUUID(),
    correlationId,
    occurredAt: trip.updatedAt,
    data,
  };
}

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
    correlationId = randomUUID(),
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
    return this.saveTransition(current, next, correlationId);
  }

  private async saveTransition(current: TripState, next: TripState, correlationId = randomUUID()): Promise<TripState> {
    const assignments = ['#status = :next', 'revision = :revision', 'updatedAt = :updatedAt'];
    const values: Record<string, unknown> = {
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
    const lifecycleEvent = 'status' in next && current.status !== next.status
      ? tripLifecycleEvent(
        next.status === 'in_progress'
          ? 'TripStarted'
          : next.status === 'completed'
            ? 'TripCompleted'
            : next.status === 'cancelled'
              ? 'TripCancelled'
              : 'TripStarted',
        next,
        correlationId,
      )
      : undefined;
    if (lifecycleEvent) {
      assignments.push('outboxEvent = :outboxEvent');
      values[':outboxEvent'] = lifecycleEvent;
    }

    try {
      await this.client.send(new UpdateCommand({
        TableName: tripTable,
        Key: { trip_id: current.id },
        ConditionExpression: 'attribute_exists(trip_id) AND revision = :expected AND #status = :current',
        UpdateExpression: lifecycleEvent
          ? `SET ${assignments.join(', ')} REMOVE outboxPublishedAt`
          : `SET ${assignments.join(', ')}`,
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
