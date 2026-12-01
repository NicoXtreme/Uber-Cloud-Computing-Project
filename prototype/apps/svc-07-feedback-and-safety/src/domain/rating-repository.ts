import type { TripRating } from './rating.js';

export interface TripRatingRepository {
  create(rating: TripRating): Promise<TripRating>;
}

export class TripRatingRepositoryError extends Error {
  constructor(readonly code: 'conflict' | 'storage_failure', message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'TripRatingRepositoryError';
  }
}
