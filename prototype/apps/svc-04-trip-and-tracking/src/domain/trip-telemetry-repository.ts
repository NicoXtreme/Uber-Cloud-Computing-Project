import type { TripLocation, TripRoutePage } from './trip-telemetry.js';

export interface TripTelemetryRepository {
  record(tripId: string, location: TripLocation): Promise<void>;
  latest(tripId: string): Promise<TripLocation | null>;
  route(
    tripId: string,
    options: Readonly<{ limit: number; cursor?: string }>,
  ): Promise<TripRoutePage>;
}
