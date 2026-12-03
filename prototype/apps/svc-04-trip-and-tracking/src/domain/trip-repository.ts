import type { NewTrip, TripState, TripTransition } from './trip.js';

export interface TripRepository {
  create(input: NewTrip, now?: Date): Promise<TripState>;
  findById(tripId: string): Promise<TripState | null>;
  transition(
    tripId: string,
    expectedRevision: number,
    change: TripTransition,
    now?: Date,
    correlationId?: string,
  ): Promise<TripState>;
}

type TripRepositoryErrorCode = 'already_exists' | 'not_found' | 'conflict' | 'storage_failure';

export class TripRepositoryError extends Error {
  constructor(
    readonly code: TripRepositoryErrorCode,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'TripRepositoryError';
  }
}
