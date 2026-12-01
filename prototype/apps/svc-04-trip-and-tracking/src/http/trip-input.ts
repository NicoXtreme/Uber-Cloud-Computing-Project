import { resourceId } from '../domain/trip.js';
import type { Coordinate } from '../domain/trip.js';
import { TripHttpError } from './trip-errors.js';

function invalid(path: string, code: string, message: string): never {
  throw new TripHttpError(422, [{ path, location: 'body', code, message }]);
}

function object(value: unknown, path: string, fields: readonly string[]): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return invalid(path, 'INVALID_TYPE', 'An object is required.');
  }

  const unknown = Object.keys(value).find((key) => !fields.includes(key));
  if (unknown !== undefined) {
    const token = unknown.replaceAll('~', '~0').replaceAll('/', '~1');
    return invalid(`${path}/${token}`, 'UNEXPECTED_FIELD', 'This field is not accepted.');
  }
  return value as Record<string, unknown>;
}

function boundedNumber(value: unknown, path: string, limit: number): number {
  if (typeof value !== 'number') {
    return invalid(path, 'INVALID_TYPE', 'A number is required.');
  }
  if (!Number.isFinite(value) || Math.abs(value) > limit) {
    return invalid(path, 'OUT_OF_RANGE', `The value must be between -${limit} and ${limit}.`);
  }
  return value;
}

function coordinate(value: unknown, path: string): Coordinate {
  const { latitude, longitude } = object(value, path, ['latitude', 'longitude']);
  return {
    latitude: boundedNumber(latitude, `${path}/latitude`, 90),
    longitude: boundedNumber(longitude, `${path}/longitude`, 180),
  };
}

export function readTripId(value: unknown): string {
  try {
    return resourceId(value, 'tripId');
  } catch {
    throw new TripHttpError(400, [{
      path: 'tripId',
      location: 'path',
      code: 'INVALID_VALUE',
      message: 'A valid trip identifier is required.',
    }]);
  }
}

export function readCancellation(body: unknown): string | undefined {
  const { reason } = object(body, '', ['reason']);
  if (reason === undefined) return undefined;
  if (typeof reason !== 'string' || reason.length === 0 || [...reason].length > 1000) {
    return invalid('/reason', 'INVALID_VALUE', 'The reason must contain 1 to 1000 characters.');
  }
  return reason;
}

export function readDestinationUpdate(body: unknown): Coordinate {
  const { destination } = object(body, '', ['destination']);
  if (destination === undefined) {
    return invalid('/destination', 'REQUIRED_FIELD', 'A destination coordinate is required.');
  }
  return coordinate(destination, '/destination');
}
