import type { Coordinate } from './trip.js';
import { TripDomainError } from './trip.js';
import type { TripLocation } from './trip-telemetry.js';

export function simulateTrajectory(
  start: Coordinate,
  destination: Coordinate,
  recordedAt: string,
  pointCount = 5,
  intervalMilliseconds = 10_000,
): readonly TripLocation[] {
  const firstTimestamp = Date.parse(recordedAt);
  if (
    typeof recordedAt !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/i.test(recordedAt) ||
    !Number.isFinite(firstTimestamp)
  ) {
    throw new TripDomainError('recordedAt must be a valid timestamp.');
  }
  if (!Number.isSafeInteger(pointCount) || pointCount < 2 || pointCount > 100) {
    throw new TripDomainError('pointCount must be between 2 and 100.');
  }
  if (!Number.isSafeInteger(intervalMilliseconds) || intervalMilliseconds < 1) {
    throw new TripDomainError('intervalMilliseconds must be a positive safe integer.');
  }
  const lastTimestamp = firstTimestamp + (pointCount - 1) * intervalMilliseconds;
  if (!Number.isSafeInteger(lastTimestamp) || !Number.isFinite(new Date(lastTimestamp).getTime())) {
    throw new TripDomainError('The simulated route timestamps exceed the supported date range.');
  }
  for (const [name, coordinate] of [['start', start], ['destination', destination]] as const) {
    if (
      !Number.isFinite(coordinate.latitude) || coordinate.latitude < -90 || coordinate.latitude > 90 ||
      !Number.isFinite(coordinate.longitude) || coordinate.longitude < -180 || coordinate.longitude > 180
    ) {
      throw new TripDomainError(`${name} must contain valid latitude and longitude coordinates.`);
    }
  }

  return Array.from({ length: pointCount }, (_, index) => {
    const progress = index / (pointCount - 1);
    return {
      position: {
        latitude: start.latitude + (destination.latitude - start.latitude) * progress,
        longitude: start.longitude + (destination.longitude - start.longitude) * progress,
      },
      recordedAt: new Date(firstTimestamp + index * intervalMilliseconds).toISOString(),
    };
  });
}
