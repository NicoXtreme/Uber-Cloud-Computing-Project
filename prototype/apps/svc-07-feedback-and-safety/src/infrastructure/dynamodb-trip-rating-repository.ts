import { ConditionalCheckFailedException } from '@aws-sdk/client-dynamodb';
import { PutCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { ratingStorageId, resourceId, validateTripRating } from '../domain/rating.js';
import type { TripRating } from '../domain/rating.js';
import { TripRatingRepositoryError } from '../domain/rating-repository.js';
import type {
  RatingHistoryItem, RatingHistoryPage, RatingSummary, TripRatingRepository,
} from '../domain/rating-repository.js';
import { ratingTable } from './dynamodb.js';

type DocumentSender = Pick<DynamoDBDocumentClient, 'send'>;
type HistoryKey = Readonly<{ record_id: string; recipient_id: string; history_key: string }>;

export const ratingHistoryIndex = 'recipient-history';

function decodeCursor(cursor: string, userId: string): HistoryKey {
  try {
    if (!/^[A-Za-z0-9_-]{1,2048}$/.test(cursor)) throw new Error('Malformed cursor');
    const key: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    if (typeof key !== 'object' || key === null) throw new Error('Invalid cursor key');
    const value = key as Record<string, unknown>;
    if (
      value.recipient_id !== userId ||
      typeof value.history_key !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z#[A-Za-z0-9_-]{1,128}$/.test(value.history_key) ||
      typeof value.record_id !== 'string' ||
      !/^rating_[A-Za-z0-9_-]{1,512}$/.test(value.record_id)
    ) {
      throw new Error('Invalid cursor key');
    }
    return {
      recipient_id: userId,
      history_key: value.history_key,
      record_id: value.record_id,
    };
  } catch {
    throw new TripRatingRepositoryError('invalid_cursor', 'The rating history cursor is invalid.');
  }
}

function historyItem(item: Record<string, unknown>, userId: string): RatingHistoryItem {
  if (
    item.recordType !== 'trip_rating' ||
    item.recipient_id !== userId ||
    typeof item.id !== 'string' ||
    typeof item.tripId !== 'string' ||
    typeof item.score !== 'number' ||
    !Number.isSafeInteger(item.score) || item.score < 1 || item.score > 5 ||
    typeof item.createdAt !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(item.createdAt) ||
    !Number.isFinite(Date.parse(item.createdAt)) ||
    new Date(item.createdAt).toISOString() !== item.createdAt
  ) {
    throw new TripRatingRepositoryError('storage_failure', 'The stored rating history contains an invalid record.');
  }
  if (item.comment !== undefined && (typeof item.comment !== 'string' || item.comment.length < 1 ||
      [...item.comment].length > 1000)) {
    throw new TripRatingRepositoryError('storage_failure', 'The stored rating history contains an invalid comment.');
  }
  return {
    id: item.id,
    tripId: item.tripId,
    score: item.score,
    ...(item.comment === undefined ? {} : { comment: item.comment }),
    createdAt: item.createdAt,
  };
}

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
          recipient_id: validRating.recipientId,
          history_key: `${validRating.createdAt}#${validRating.id}`,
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

  async listByRecipient(
    userId: string,
    { limit, cursor }: Readonly<{ limit: number; cursor?: string }>,
  ): Promise<RatingHistoryPage> {
    const recipientId = resourceId(userId, 'userId');
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
      throw new TripRatingRepositoryError('invalid_cursor', 'The rating history limit must be between 1 and 100.');
    }
    const start = cursor === undefined ? undefined : decodeCursor(cursor, recipientId);
    try {
      const { Items = [] } = await this.client.send(new QueryCommand({
        TableName: ratingTable,
        IndexName: ratingHistoryIndex,
        KeyConditionExpression: 'recipient_id = :recipient',
        ExpressionAttributeValues: { ':recipient': recipientId },
        ScanIndexForward: false,
        Limit: limit + 1,
        ...(start ? { ExclusiveStartKey: start } : {}),
      }));
      const hasMore = Items.length > limit;
      const pageItems = Items.slice(0, limit);
      const lastVisible = pageItems.at(-1);
      let nextCursor: string | null = null;
      if (hasMore && (!lastVisible || typeof lastVisible.history_key !== 'string' ||
          typeof lastVisible.record_id !== 'string')) {
        throw new TripRatingRepositoryError('storage_failure', 'The rating history page has an invalid cursor key.');
      }
      if (hasMore && lastVisible) {
        nextCursor = Buffer.from(JSON.stringify({
          recipient_id: recipientId,
          history_key: lastVisible.history_key,
          record_id: lastVisible.record_id,
        })).toString('base64url');
      }
      return {
        items: pageItems.map((item) => historyItem(item, recipientId)),
        nextCursor,
      };
    } catch (cause) {
      if (cause instanceof TripRatingRepositoryError) throw cause;
      throw new TripRatingRepositoryError('storage_failure', 'Could not query rating history.', { cause });
    }
  }

  async summaryByRecipient(userId: string): Promise<RatingSummary> {
    const recipientId = resourceId(userId, 'userId');
    let cursor: Record<string, unknown> | undefined;
    let count = 0;
    let sum = 0;
    try {
      do {
        const { Items = [], LastEvaluatedKey } = await this.client.send(new QueryCommand({
          TableName: ratingTable,
          IndexName: ratingHistoryIndex,
          KeyConditionExpression: 'recipient_id = :recipient',
          ExpressionAttributeValues: { ':recipient': recipientId },
          ScanIndexForward: false,
          Limit: 100,
          ...(cursor ? { ExclusiveStartKey: cursor } : {}),
        }));
        for (const item of Items) {
          historyItem(item, recipientId);
          sum += item.score;
          count += 1;
        }
        cursor = LastEvaluatedKey;
      } while (cursor);
    } catch (cause) {
      if (cause instanceof TripRatingRepositoryError) throw cause;
      throw new TripRatingRepositoryError('storage_failure', 'Could not calculate the rating summary.', { cause });
    }
    return { userId: recipientId, average: count === 0 ? null : sum / count, count };
  }
}
