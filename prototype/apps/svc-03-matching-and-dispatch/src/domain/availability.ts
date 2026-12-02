import { DispatchError } from './errors.js';

export interface Coordinate {
  readonly latitude: number;
  readonly longitude: number;
}

export interface DriverAvailability {
  readonly driverId: string;
  readonly available: boolean;
  readonly location?: Coordinate;
  readonly updatedAt: string;
  readonly expiresAt?: string;
}

export interface SetAvailabilityInput {
  readonly driverId: string;
  readonly available: boolean;
  readonly location?: unknown;
  readonly eligible?: boolean;
}

export function parseDriverId(value: unknown): string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(value)) {
    throw new DispatchError('validation_failed', 'driverId must be a valid resource id.');
  }
  return value;
}

export function parseCoordinate(value: unknown, field = 'location'): Coordinate {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new DispatchError('validation_failed', `${field} must be an object.`);
  }
  const obj = value as Record<string, unknown>;
  const latitude = obj.latitude;
  const longitude = obj.longitude;
  if (typeof latitude !== 'number' || !Number.isFinite(latitude) || latitude < -90 || latitude > 90) {
    throw new DispatchError('validation_failed', `${field}.latitude must be between -90 and 90.`);
  }
  if (typeof longitude !== 'number' || !Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
    throw new DispatchError('validation_failed', `${field}.longitude must be between -180 and 180.`);
  }
  return { latitude, longitude };
}

export function normalizeAvailabilityInput(input: SetAvailabilityInput): { driverId: string; available: boolean; location?: Coordinate } {
  const driverId = parseDriverId(input.driverId);
  if (typeof input.available !== 'boolean') {
    throw new DispatchError('validation_failed', 'available must be a boolean.');
  }
  if (input.available && input.eligible === false) {
    throw new DispatchError('validation_failed', 'Driver is not eligible to become available.');
  }
  let location: Coordinate | undefined;
  if (input.location !== undefined) {
    location = parseCoordinate(input.location);
  }
  if (input.available && !location) {
    throw new DispatchError('validation_failed', 'location is required when available is true.');
  }
  return { driverId, available: input.available, location };
}