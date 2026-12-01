import { randomUUID } from 'node:crypto';

export type RatingRole = 'rider' | 'driver';

export type TripParticipants = Readonly<{
  tripId: string;
  riderId: string;
  driverId: string;
  status: string;
}>;

export type NewTripRating = Readonly<{
  tripId: string;
  authorId: string;
  authorRole: RatingRole;
  recipientId: string;
  score: number;
  comment?: string;
  tip?: Readonly<{ amountMinor: number; currency: string }>;
}>;

export type TripRating = NewTripRating & Readonly<{
  id: string;
  createdAt: string;
}>;

export type RatingInput = Readonly<{
  score: number;
  comment?: string;
  tip?: Readonly<{ amountMinor: number; currency: string }>;
}>;

export class RatingDomainError extends Error {
  constructor(readonly code: 'invalid' | 'ineligible' | 'trip_not_complete', message: string) {
    super(message);
    this.name = 'RatingDomainError';
  }
}

export function resourceId(value: unknown, field: string): string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(value)) {
    throw new RatingDomainError('invalid', `${field} must be a valid resource identifier.`);
  }
  return value;
}

export function validateRatingInput(input: RatingInput): RatingInput {
  if (!Number.isSafeInteger(input.score) || input.score < 1 || input.score > 5) {
    throw new RatingDomainError('invalid', 'score must be an integer between 1 and 5.');
  }
  if (input.comment !== undefined &&
      (typeof input.comment !== 'string' || input.comment.length < 1 || [...input.comment].length > 1000)) {
    throw new RatingDomainError('invalid', 'comment must contain 1 to 1000 characters.');
  }
  if (input.tip !== undefined &&
      (typeof input.tip.amountMinor !== 'number' || !Number.isSafeInteger(input.tip.amountMinor) ||
       input.tip.amountMinor < 0 ||
       !/^[A-Z]{3}$/.test(input.tip.currency))) {
    throw new RatingDomainError('invalid', 'tip must contain a nonnegative amount and ISO currency code.');
  }
  return input;
}

export function createTripRating(
  trip: TripParticipants,
  authorId: string,
  authorRole: RatingRole,
  input: RatingInput,
  now = new Date(),
): TripRating {
  resourceId(trip.tripId, 'tripId');
  const riderId = resourceId(trip.riderId, 'riderId');
  const driverId = resourceId(trip.driverId, 'driverId');
  const validAuthor = resourceId(authorId, 'authorId');
  if (trip.status !== 'completed') {
    throw new RatingDomainError('trip_not_complete', 'Only completed trips can be rated.');
  }
  const recipientId = authorRole === 'rider' && validAuthor === riderId
    ? driverId
    : authorRole === 'driver' && validAuthor === driverId
      ? riderId
      : null;
  if (recipientId === null) {
    throw new RatingDomainError('ineligible', 'Only a trip participant can submit a rating.');
  }
  if (!Number.isFinite(now.getTime())) {
    throw new RatingDomainError('invalid', 'The rating clock must provide a valid date.');
  }

  const validated = validateRatingInput(input);
  return {
    id: randomUUID(),
    tripId: trip.tripId,
    authorId: validAuthor,
    authorRole,
    recipientId,
    ...validated,
    createdAt: now.toISOString(),
  };
}

export function validateTripRating(rating: TripRating): TripRating {
  resourceId(rating.id, 'id');
  resourceId(rating.tripId, 'tripId');
  const authorId = resourceId(rating.authorId, 'authorId');
  const recipientId = resourceId(rating.recipientId, 'recipientId');
  if ((rating.authorRole !== 'rider' && rating.authorRole !== 'driver') || authorId === recipientId) {
    throw new RatingDomainError('invalid', 'The rating author, role or recipient is invalid.');
  }
  validateRatingInput(rating);
  if (
    typeof rating.createdAt !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(rating.createdAt) ||
    !Number.isFinite(Date.parse(rating.createdAt)) ||
    new Date(rating.createdAt).toISOString() !== rating.createdAt
  ) {
    throw new RatingDomainError('invalid', 'createdAt must be a canonical UTC timestamp.');
  }
  return rating;
}

export function ratingStorageId(tripId: string, authorId: string): string {
  return `rating_${Buffer.from(JSON.stringify([resourceId(tripId, 'tripId'), resourceId(authorId, 'authorId')]))
    .toString('base64url')}`;
}
