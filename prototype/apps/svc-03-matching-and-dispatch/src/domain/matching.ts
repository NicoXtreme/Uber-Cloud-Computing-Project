import type { Coordinate } from '../domain/availability.js';
import type { CandidateDriver } from '../domain/candidate.js';
import { DispatchError } from '../domain/errors.js';

export interface CandidateQuery {
  readonly latitude: number;
  readonly longitude: number;
  readonly radiusKm?: number;
  readonly limit?: number;
}

export interface CandidateStore {
  findNearby(center: Coordinate, radiusKm: number, limit: number): Promise<CandidateDriver[]>;
  get(driverId: string): Promise<unknown>;
}

export async function rankCandidates(
  store: CandidateStore,
  query: CandidateQuery,
  defaults: { radiusKm: number; limit: number } = { radiusKm: 5, limit: 10 },
): Promise<CandidateDriver[]> {
  const latitude = query.latitude;
  const longitude = query.longitude;
  if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90) throw new DispatchError('validation_failed', 'latitude invalid');
  if (!Number.isFinite(longitude) || longitude < -180 || longitude > 180) throw new DispatchError('validation_failed', 'longitude invalid');
  const radiusKm = query.radiusKm ?? defaults.radiusKm;
  const limit = query.limit ?? defaults.limit;
  return store.findNearby({ latitude, longitude }, radiusKm, limit);
}