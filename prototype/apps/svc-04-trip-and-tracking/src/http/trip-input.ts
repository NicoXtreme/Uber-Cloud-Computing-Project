import { resourceId } from '../domain/trip.js';
import type { Coordinate } from '../domain/trip.js';
import { TripHttpError } from './trip-errors.js';
import type { TripLocation } from '../domain/trip-telemetry.js';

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

export function readTripLocation(body: unknown): TripLocation {
  const { position, recordedAt } = object(body, '', ['position', 'recordedAt']);
  if (position === undefined) {
    return invalid('/position', 'REQUIRED_FIELD', 'A position coordinate is required.');
  }
  if (recordedAt === undefined) {
    return invalid('/recordedAt', 'REQUIRED_FIELD', 'A recordedAt timestamp is required.');
  }
  const timestampPattern = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):([0-5]\d):([0-5]\d)(?:\.\d+)?(?:Z|[+-](?:0\d|1\d|2[0-3]):[0-5]\d)$/i;
  if (typeof recordedAt !== 'string') {
    return invalid('/recordedAt', 'INVALID_VALUE', 'A valid ISO 8601 timestamp with a timezone is required.');
  }
  const match = timestampPattern.exec(recordedAt);
  if (
    !match || !Number.isFinite(Date.parse(recordedAt)) ||
    new Date(`${match[1]}-${match[2]}-${match[3]}T00:00:00Z`).toISOString().slice(0, 10) !==
      `${match[1]}-${match[2]}-${match[3]}` || Number(match[4]) > 23
  ) {
    return invalid('/recordedAt', 'INVALID_VALUE', 'A valid ISO 8601 timestamp with a timezone is required.');
  }
  return { position: coordinate(position, '/position'), recordedAt };
}

export function readRouteOptions(query: Record<string, unknown>): Readonly<{ limit: number; cursor?: string }> {
  const unknown = Object.keys(query).find((key) => key !== 'limit' && key !== 'cursor');
  if (unknown !== undefined) {
    throw new TripHttpError(400, [{
      path: unknown,
      location: 'query',
      code: 'UNEXPECTED_PARAMETER',
      message: 'This query parameter is not accepted.',
    }]);
  }

  const rawLimit = query.limit;
  const limit = rawLimit === undefined ? 20 : typeof rawLimit === 'string' && /^\d+$/.test(rawLimit)
    ? Number(rawLimit)
    : Number.NaN;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
    throw new TripHttpError(400, [{
      path: 'limit',
      location: 'query',
      code: 'INVALID_VALUE',
      message: 'The limit must be an integer between 1 and 100.',
    }]);
  }

  const cursor = query.cursor;
  if (cursor === undefined) return { limit };
  if (typeof cursor !== 'string' || cursor.length > 2048 || !/^[A-Za-z0-9_-]+$/.test(cursor)) {
    throw new TripHttpError(400, [{
      path: 'cursor',
      location: 'query',
      code: 'INVALID_VALUE',
      message: 'The cursor must be a valid opaque route cursor.',
    }]);
  }
  return { limit, cursor };
}
