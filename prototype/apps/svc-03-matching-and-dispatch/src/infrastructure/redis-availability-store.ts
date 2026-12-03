import { createClient } from 'redis';
import { DispatchError } from '../domain/errors.js';
import type { Coordinate, DriverAvailability } from '../domain/availability.js';
import type { CandidateDriver } from '../domain/candidate.js';

export interface AvailabilityStore {
  setAvailable(driverId: string, location: Coordinate, ttlSeconds: number): Promise<DriverAvailability>;
  setUnavailable(driverId: string): Promise<DriverAvailability>;
  get(driverId: string): Promise<DriverAvailability | null>;
  isActiveAndEligible(driverId: string, eligible: boolean): Promise<boolean>;
  findNearby(center: Coordinate, radiusKm: number, limit: number): Promise<CandidateDriver[]>;
  close(): Promise<void>;
}

type RedisClient = ReturnType<typeof createClient>;

const GEO_KEY = 'dispatch:drivers:geo';
const AVAIL_KEY = (driverId: string) => `dispatch:driver:${driverId}:availability`;
const LOC_KEY = (driverId: string) => `dispatch:driver:${driverId}:location`;

export class RedisAvailabilityStore implements AvailabilityStore {
  constructor(private readonly client: RedisClient, private readonly now: () => Date = () => new Date()) {}

  static async connect(url: string, now?: () => Date): Promise<RedisAvailabilityStore> {
    const client = createClient({ url });
    client.on('error', () => undefined);
    await client.connect();
    return new RedisAvailabilityStore(client, now);
  }

  async setAvailable(driverId: string, location: Coordinate, ttlSeconds: number): Promise<DriverAvailability> {
    if (!Number.isInteger(ttlSeconds) || ttlSeconds <= 0) {
      throw new DispatchError('validation_failed', 'ttlSeconds must be a positive integer.');
    }
    const now = this.now();
    const updatedAt = now.toISOString();
    const expiresAt = new Date(now.getTime() + ttlSeconds * 1000).toISOString();
    const payload = JSON.stringify({ driverId, available: true, location, updatedAt, expiresAt });
    const multi = this.client.multi();
    multi.set(AVAIL_KEY(driverId), payload, { EX: ttlSeconds });
    multi.set(LOC_KEY(driverId), JSON.stringify(location), { EX: ttlSeconds });
    multi.geoAdd(GEO_KEY, { longitude: location.longitude, latitude: location.latitude, member: driverId });
    await multi.exec();
    return { driverId, available: true, location, updatedAt, expiresAt };
  }

  async setUnavailable(driverId: string): Promise<DriverAvailability> {
    const now = this.now().toISOString();
    const multi = this.client.multi();
    multi.del(AVAIL_KEY(driverId));
    multi.del(LOC_KEY(driverId));
    multi.zRem(GEO_KEY, driverId);
    await multi.exec();
    return { driverId, available: false, updatedAt: now };
  }

  async get(driverId: string): Promise<DriverAvailability | null> {
    const raw = await this.client.get(AVAIL_KEY(driverId));
    if (!raw) {
      await this.client.zRem(GEO_KEY, driverId);
      return null;
    }
    try {
      const parsed = JSON.parse(raw) as DriverAvailability;
      if (!parsed.available) return null;
      return parsed;
    } catch (cause) {
      throw new DispatchError('storage_failure', 'Could not parse driver availability.', { cause });
    }
  }

  async isActiveAndEligible(driverId: string, eligible: boolean): Promise<boolean> {
    if (!eligible) return false;
    const record = await this.get(driverId);
    return record?.available === true;
  }

  async findNearby(center: Coordinate, radiusKm: number, limit: number): Promise<CandidateDriver[]> {
    if (!Number.isFinite(radiusKm) || radiusKm <= 0) {
      throw new DispatchError('validation_failed', 'radiusKm must be positive.');
    }
    if (!Number.isInteger(limit) || limit <= 0) {
      throw new DispatchError('validation_failed', 'limit must be a positive integer.');
    }
    const rows = await this.client.geoSearchWith(
      GEO_KEY,
      { longitude: center.longitude, latitude: center.latitude },
      { radius: radiusKm, unit: 'km' },
      // redis-node's typed replies list doesn't accept a bare WITHDIST literal
      // from a const tuple; the cast forwards the exact string the server needs.
      ['WITHDIST'] as unknown as never,
      { SORT: 'ASC', COUNT: { value: limit } } as unknown as never,
    ) as unknown as Array<{ member: string; distance: string | number }>;
    const candidates: CandidateDriver[] = [];
    for (const row of rows) {
      const active = await this.get(row.member);
      if (!active) continue;
      const distanceKm = Number(row.distance);
      if (!Number.isFinite(distanceKm)) continue;
      candidates.push({ driverId: row.member, distanceKm });
    }
    candidates.sort((a, b) => a.distanceKm - b.distanceKm || a.driverId.localeCompare(b.driverId));
    return candidates.slice(0, limit);
  }

  async close(): Promise<void> {
    if (this.client.isOpen) await this.client.quit();
  }
}