import { ConditionalCheckFailedException } from '@aws-sdk/client-dynamodb';
import { PutCommand } from '@aws-sdk/lib-dynamodb';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { ratingStorageId, resourceId, validateTripRating } from '../domain/rating.js';
import type { TripRating } from '../domain/rating.js';
import { TripRatingRepositoryError } from '../domain/rating-repository.js';
import type { TripRatingRepository } from '../domain/rating-repository.js';
import { ratingTable } from './dynamodb.js';

type DocumentSender = Pick<DynamoDBDocumentClient, 'send'>;

export class DynamoDbTripRatingRepository implements TripRatingRepository {
  constructor(private readonly client: DocumentSender) {}

  async create(rating: TripRating): Promise<TripRating> {
    const validRating = validateTripRating(rating);
    const tripId = resourceId(validRating.tripId, 'tripId');
    const authorId = resourceId(validRating.authorId, 'authorId');
    const recordId = ratingStorageId(tripId, authorId);
    try {
      await this.client.send(new PutCommand({
        TableName: ratingTable,
        Item: {
          record_id: recordId,
          recordType: 'trip_rating',
          ...validRating,
        },
        ConditionExpression: 'attribute_not_exists(record_id)',
      }));
      return validRating;
    } catch (cause) {
      if (cause instanceof ConditionalCheckFailedException) {
        throw new TripRatingRepositoryError('conflict', 'This participant already rated the trip.', { cause });
      }
      throw new TripRatingRepositoryError('storage_failure', 'Could not store the trip rating.', { cause });
    }
  }
}
