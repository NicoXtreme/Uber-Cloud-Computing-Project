import { randomUUID } from 'node:crypto';
import {
  calculateFareAmountMinor,
  estimateEtaSeconds,
  haversineDistanceKm,
  isPointInPolygon,
  parseCoordinate,
  parseServiceType,
  serviceTypes,
  type Coordinate,
  type Money,
  type PricingRule,
  type ServiceType,
  type ServiceZone,
} from '../domain/pricing.js';
import { PricingError } from '../domain/errors.js';

export interface Estimate {
  readonly quoteId: string;
  readonly fare: Money;
  readonly etaSeconds: number;
  readonly expiresAt: string;
  readonly distanceKm: number;
  readonly serviceType: ServiceType;
}

export interface PricingRepository {
  resolveZone(point: Coordinate): Promise<ServiceZone | null>;
  getPricingRule(marketId: string, serviceType: ServiceType): Promise<PricingRule | null>;
  upsertPricingRule(rule: PricingRule): Promise<PricingRule>;
  createGeofence(zone: Omit<ServiceZone, 'surgeMultiplier'> & { surgeMultiplier?: number }): Promise<ServiceZone>;
  replaceGeofence(zone: Omit<ServiceZone, 'surgeMultiplier'> & { surgeMultiplier?: number }): Promise<ServiceZone>;
}

export interface PricingServiceOptions {
  readonly now?: () => Date;
  readonly quoteTtlSeconds?: number;
  readonly averageSpeedKmh?: number;
}

export class PricingService {
  private readonly now: () => Date;
  private readonly quoteTtlSeconds: number;
  private readonly averageSpeedKmh: number;

  constructor(
    private readonly repo: PricingRepository,
    options: PricingServiceOptions = {},
  ) {
    this.now = options.now ?? (() => new Date());
    this.quoteTtlSeconds = options.quoteTtlSeconds ?? 300;
    this.averageSpeedKmh = options.averageSpeedKmh ?? 24;
  }

  async estimate(input: {
    pickupLat: unknown;
    pickupLng: unknown;
    destinationLat: unknown;
    destinationLng: unknown;
    serviceType: unknown;
  }): Promise<Estimate> {
    const pickup = parseCoordinate({ latitude: input.pickupLat, longitude: input.pickupLng }, 'pickup');
    const destination = parseCoordinate(
      { latitude: input.destinationLat, longitude: input.destinationLng },
      'destination',
    );
    const serviceType = parseServiceType(input.serviceType);
    const zone = await this.repo.resolveZone(pickup);
    if (!zone) {
      throw new PricingError('not_found', 'No service zone covers the pickup coordinate.');
    }
    const rule = await this.repo.getPricingRule(zone.marketId, serviceType);
    if (!rule) {
      throw new PricingError('not_found', 'No pricing rule exists for the resolved market and service type.');
    }
    const distanceKm = haversineDistanceKm(pickup, destination);
    const etaSeconds = estimateEtaSeconds(distanceKm, this.averageSpeedKmh);
    const amountMinor = calculateFareAmountMinor(rule, distanceKm, etaSeconds, zone.surgeMultiplier);
    const now = this.now();
    return {
      quoteId: `quote_${randomUUID().replace(/-/g, '').slice(0, 12)}`,
      fare: { amountMinor, currency: rule.baseFare.currency },
      etaSeconds,
      expiresAt: new Date(now.getTime() + this.quoteTtlSeconds * 1000).toISOString(),
      distanceKm,
      serviceType,
    };
  }

  async getSurge(input: { latitude: unknown; longitude: unknown }): Promise<{ multiplier: number }> {
    const point = parseCoordinate({ latitude: input.latitude, longitude: input.longitude }, 'point');
    const zone = await this.repo.resolveZone(point);
    if (!zone) throw new PricingError('not_found', 'No service zone covers the coordinate.');
    return { multiplier: zone.surgeMultiplier };
  }

  async resolveGeofence(input: { latitude: unknown; longitude: unknown }): Promise<{ geofenceId: string; marketId: string }> {
    const point = parseCoordinate({ latitude: input.latitude, longitude: input.longitude }, 'point');
    const zone = await this.repo.resolveZone(point);
    if (!zone) throw new PricingError('not_found', 'No service zone covers the coordinate.');
    return { geofenceId: zone.geofenceId, marketId: zone.marketId };
  }
}

export function createSeedRepository(): PricingRepository {
  const zones: ServiceZone[] = [
    {
      geofenceId: 'gf_bogota_center',
      marketId: 'mkt_bogota',
      surgeMultiplier: 1.2,
      polygon: [
        { latitude: 4.75, longitude: -74.12 },
        { latitude: 4.75, longitude: -74.02 },
        { latitude: 4.55, longitude: -74.02 },
        { latitude: 4.55, longitude: -74.12 },
      ],
    },
  ];
  const rules: PricingRule[] = [
    rule('mkt_bogota', 'standard', 450000, 120000, 2500),
    rule('mkt_bogota', 'premium', 750000, 180000, 3500),
    rule('mkt_bogota', 'xl', 950000, 220000, 4200),
  ];

  return {
    async resolveZone(point) {
      return zones.find((z) => isPointInPolygon(point, z.polygon)) ?? null;
    },
    async getPricingRule(marketId, serviceType) {
      return rules.find((r) => r.marketId === marketId && r.serviceType === serviceType) ?? null;
    },
    async upsertPricingRule(next) {
      const idx = rules.findIndex((r) => r.marketId === next.marketId && r.serviceType === next.serviceType);
      if (idx >= 0) rules[idx] = next;
      else rules.push(next);
      return next;
    },
    async createGeofence(zone) {
      if (zones.some((z) => z.geofenceId === zone.geofenceId)) {
        throw new PricingError('validation_failed', 'Geofence already exists.');
      }
      const created: ServiceZone = { ...zone, surgeMultiplier: clampSurge(zone.surgeMultiplier ?? 1) };
      zones.push(created);
      return created;
    },
    async replaceGeofence(zone) {
      const idx = zones.findIndex((z) => z.geofenceId === zone.geofenceId);
      if (idx < 0) throw new PricingError('not_found', 'Geofence not found.');
      const next: ServiceZone = { ...zone, surgeMultiplier: clampSurge(zone.surgeMultiplier ?? 1) };
      zones[idx] = next;
      return next;
    },
  };
}

function clampSurge(value: number): number {
  if (!Number.isFinite(value) || value < 1 || value > 10) {
    throw new PricingError('validation_failed', 'surgeMultiplier must be between 1 and 10.');
  }
  return value;
}

function rule(marketId: string, serviceType: ServiceType, base: number, km: number, min: number): PricingRule {
  const currency = 'COP';
  return {
    marketId,
    serviceType,
    baseFare: { amountMinor: base, currency },
    perKilometer: { amountMinor: km, currency },
    perMinute: { amountMinor: min, currency },
  };
}

export { serviceTypes };