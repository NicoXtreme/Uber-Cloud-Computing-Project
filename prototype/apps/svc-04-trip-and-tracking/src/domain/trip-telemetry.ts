import type { Coordinate } from './trip.js';
import { TripDomainError } from './trip.js';

export type TripLocation = Readonly<{
  position: Coordinate;
  recordedAt: string;
}>;

export type TripRoutePage = Readonly<{
  items: readonly TripLocation[];
  nextCursor: string | null;
}>;

export function restoreTripLocation(value: unknown): TripLocation {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new TripDomainError('A trip location must be an object.');
  }
  const { position, recordedAt } = value as Record<string, unknown>;
  if (typeof position !== 'object' || position === null || Array.isArray(position)) {
    throw new TripDomainError('position must be an object.');
  }
  const { latitude, longitude } = position as Record<string, unknown>;
  if (
    typeof latitude !== 'number' || !Number.isFinite(latitude) || latitude < -90 || latitude > 90 ||
    typeof longitude !== 'number' || !Number.isFinite(longitude) || longitude < -180 || longitude > 180
  ) {
    throw new TripDomainError('position must contain valid latitude and longitude coordinates.');
  }
  const timestampPattern =
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):([0-5]\d):([0-5]\d)(?:\.\d+)?(?:Z|[+-](?:0\d|1\d|2[0-3]):[0-5]\d)$/i;
  if (typeof recordedAt !== 'string') {
    throw new TripDomainError('recordedAt must be an ISO 8601 timestamp with a timezone.');
  }
  const match = timestampPattern.exec(recordedAt);
  if (
    !match || !Number.isFinite(Date.parse(recordedAt)) ||
    new Date(`${match[1]}-${match[2]}-${match[3]}T00:00:00Z`).toISOString().slice(0, 10) !==
      `${match[1]}-${match[2]}-${match[3]}` || Number(match[4]) > 23
  ) {
    throw new TripDomainError('recordedAt must be an ISO 8601 timestamp with a timezone.');
  }
  return {
    position: { latitude, longitude },
    recordedAt,
  };
}
