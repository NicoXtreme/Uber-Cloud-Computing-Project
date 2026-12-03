export const tripStatuses = ['en_route_to_pickup', 'in_progress', 'completed', 'cancelled'] as const;

export type TripStatus = typeof tripStatuses[number];

export type Coordinate = Readonly<{
  latitude: number;
  longitude: number;
}>;

export type NewTrip = Readonly<{
  id: string;
  riderId: string;
  driverId: string;
  destination?: Coordinate;
  rideRequestId?: string;
  pickup?: Coordinate;
  matchedEventId?: string;
}>;

export type TripState = NewTrip & Readonly<{
  destination: Coordinate;
  status: TripStatus;
  createdAt: string;
  updatedAt: string;
  cancellationReason?: string;
  revision: number;
  matchedEventId?: string;
}>;

export type TripTransition =
  | Readonly<{ status: 'in_progress' }>
  | Readonly<{ status: 'completed' }>
  | Readonly<{ status: 'cancelled'; reason?: string }>
  | Readonly<{ destination: Coordinate }>;

const statusTransitions: Readonly<Record<TripStatus, readonly TripStatus[]>> = {
  en_route_to_pickup: ['in_progress', 'cancelled'],
  in_progress: ['completed', 'cancelled'],
  completed: [],
  cancelled: [],
};

const activeTripStatuses: ReadonlySet<TripStatus> = new Set(['en_route_to_pickup', 'in_progress']);

export class TripDomainError extends Error {
  constructor(
    message: string,
    readonly code: 'invalid_trip' | 'invalid_transition' = 'invalid_trip',
  ) {
    super(message);
    this.name = 'TripDomainError';
  }
}

function record(value: unknown, field: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new TripDomainError(`${field} must be an object.`);
  }
  return value as Record<string, unknown>;
}

export function resourceId(value: unknown, field: string): string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(value)) {
    throw new TripDomainError(`${field} must be a valid resource identifier.`);
  }
  return value;
}

function boundedNumber(value: unknown, limit: number, field: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) > limit) {
    throw new TripDomainError(`${field} must be between -${limit} and ${limit}.`);
  }
  return value;
}

function coordinate(value: unknown, field: string): Coordinate {
  const { latitude, longitude } = record(value, field);
  return {
    latitude: boundedNumber(latitude, 90, `${field}.latitude`),
    longitude: boundedNumber(longitude, 180, `${field}.longitude`),
  };
}

export function nonNegativeInteger(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new TripDomainError(`${field} must be a nonnegative safe integer.`);
  }
  return value;
}

function timestamp(value: unknown, field: string): string {
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/i.test(value) ||
    !Number.isFinite(Date.parse(value))
  ) {
    throw new TripDomainError(`${field} must be an ISO 8601 timestamp with a timezone.`);
  }
  const day = value.slice(0, 10);
  if (new Date(`${day}T00:00:00Z`).toISOString().slice(0, 10) !== day || Number(value.slice(11, 13)) > 23) {
    throw new TripDomainError(`${field} must represent a valid date and time.`);
  }
  return value;
}

function fromClock(now: Date): string {
  if (!Number.isFinite(now.getTime())) {
    throw new TripDomainError('The trip clock must provide a valid date.');
  }
  return now.toISOString();
}

function cancellationReason(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || value.length < 1 || [...value].length > 1000) {
    throw new TripDomainError('cancellationReason must contain 1 to 1000 characters.');
  }
  return value;
}

export function restoreTrip(stored: unknown): TripState {
  const value = record(stored, 'trip');
  const status = tripStatuses.find((candidate) => candidate === value.status);
  if (!status) {
    throw new TripDomainError('status is unsupported.');
  }

  const createdAt = timestamp(value.createdAt, 'createdAt');
  const updatedAt = timestamp(value.updatedAt, 'updatedAt');
  if (Date.parse(updatedAt) < Date.parse(createdAt)) {
    throw new TripDomainError('updatedAt cannot precede createdAt.');
  }

  const reason = cancellationReason(value.cancellationReason);
  if (reason !== undefined && status !== 'cancelled') {
    throw new TripDomainError('cancellationReason is only valid when the trip is cancelled.');
  }

  return {
    id: resourceId(value.id, 'id'),
    riderId: resourceId(value.riderId, 'riderId'),
    driverId: resourceId(value.driverId, 'driverId'),
    destination: coordinate(value.destination, 'destination'),
    ...(value.rideRequestId === undefined ? {} : { rideRequestId: resourceId(value.rideRequestId, 'rideRequestId') }),
    ...(value.pickup === undefined ? {} : { pickup: coordinate(value.pickup, 'pickup') }),
    status,
    createdAt,
    updatedAt,
    ...(reason === undefined ? {} : { cancellationReason: reason }),
    revision: nonNegativeInteger(value.revision, 'revision'),
    ...(typeof value.matchedEventId === 'string'
      ? { matchedEventId: value.matchedEventId }
      : {}),
  };
}

export function createTrip(input: NewTrip, now = new Date()): TripState {
  const createdAt = fromClock(now);
  return restoreTrip({
    ...input,
    destination: input.destination ?? { latitude: 0, longitude: 0 },
    status: 'en_route_to_pickup',
    createdAt,
    updatedAt: createdAt,
    revision: 0,
  });
}

export function transitionTrip(trip: TripState, change: TripTransition, now = new Date()): TripState {
  const updatedAt = fromClock(now);
  if (now.getTime() < Date.parse(trip.updatedAt)) {
    throw new TripDomainError('A transition cannot precede the last update.', 'invalid_transition');
  }

  if ('destination' in change) {
    if (!activeTripStatuses.has(trip.status)) {
      throw new TripDomainError(`Cannot change destination when trip status is ${trip.status}.`, 'invalid_transition');
    }
    return restoreTrip({
      ...trip,
      destination: change.destination,
      updatedAt,
      revision: trip.revision + 1,
    });
  }

  if (!statusTransitions[trip.status].includes(change.status)) {
    throw new TripDomainError(`Cannot transition trip from ${trip.status} to ${change.status}.`, 'invalid_transition');
  }

  return restoreTrip({
    ...trip,
    status: change.status,
    updatedAt,
    revision: trip.revision + 1,
    ...(change.status === 'cancelled' && change.reason !== undefined ? { cancellationReason: change.reason } : {}),
  });
}
