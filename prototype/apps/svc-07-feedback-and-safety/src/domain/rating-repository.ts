import type { TripRating } from './rating.js';

export type RatingHistoryItem = Readonly<{
  id: string;
  tripId: string;
  score: number;
  comment?: string;
  createdAt: string;
}>;

export type RatingHistoryPage = Readonly<{
  items: readonly RatingHistoryItem[];
  nextCursor: string | null;
}>;

export type RatingSummary = Readonly<{
  userId: string;
  average: number | null;
  count: number;
}>;

export interface TripRatingRepository {
  create(rating: TripRating): Promise<TripRating>;
  listByRecipient(
    userId: string,
    options: Readonly<{ limit: number; cursor?: string }>,
  ): Promise<RatingHistoryPage>;
  summaryByRecipient(userId: string): Promise<RatingSummary>;
}

export class TripRatingRepositoryError extends Error {
  constructor(
    readonly code: 'conflict' | 'invalid_cursor' | 'storage_failure',
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'TripRatingRepositoryError';
  }
}
