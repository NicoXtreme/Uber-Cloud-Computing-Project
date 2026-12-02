import type { Pool } from 'pg';
import { PricingError } from '../domain/errors.js';
import type { Coordinate, PricingRule, ServiceType, ServiceZone } from '../domain/pricing.js';
import type { PricingRepository } from '../domain/pricing-service.js';

interface ZoneRow {
  geofence_id: string;
  market_id: string;
  surge_multiplier: string | number;
  polygon: unknown;
}

interface RuleRow {
  market_id: string;
  service_type: ServiceType;
  base_fare_minor: string | number;
  per_kilometer_minor: string | number;
  per_minute_minor: string | number;
  currency: string;
}

function toNumber(value: string | number, field: string): number {
  const n = typeof value === 'string' ? Number(value) : value;
  if (!Number.isFinite(n)) throw new PricingError('storage_failure', `${field} is invalid.`);
  return n;
}

function mapPolygon(geojson: unknown): Coordinate[] {
  if (typeof geojson !== 'object' || geojson === null) throw new PricingError('storage_failure', 'Invalid polygon.');
  const obj = geojson as { type?: unknown; coordinates?: unknown };
  if (obj.type !== 'Polygon' || !Array.isArray(obj.coordinates) || !Array.isArray(obj.coordinates[0])) {
    throw new PricingError('storage_failure', 'Invalid polygon geometry.');
  }
  const ring = obj.coordinates[0] as unknown[];
  return ring.map((p) => {
    if (!Array.isArray(p) || p.length < 2) throw new PricingError('storage_failure', 'Invalid polygon point.');
    const [lng, lat] = p as [unknown, unknown];
    if (typeof lat !== 'number' || typeof lng !== 'number') throw new PricingError('storage_failure', 'Invalid polygon point.');
    return { latitude: lat, longitude: lng };
  });
}

function mapZone(row: ZoneRow): ServiceZone {
  return {
    geofenceId: row.geofence_id,
    marketId: row.market_id,
    surgeMultiplier: toNumber(row.surge_multiplier, 'surge_multiplier'),
    polygon: mapPolygon(row.polygon),
  };
}

function mapRule(row: RuleRow): PricingRule {
  return {
    marketId: row.market_id,
    serviceType: row.service_type,
    baseFare: { amountMinor: toNumber(row.base_fare_minor, 'base_fare_minor'), currency: row.currency },
    perKilometer: { amountMinor: toNumber(row.per_kilometer_minor, 'per_kilometer_minor'), currency: row.currency },
    perMinute: { amountMinor: toNumber(row.per_minute_minor, 'per_minute_minor'), currency: row.currency },
  };
}

export class PostgresPricingRepository implements PricingRepository {
  constructor(private readonly pool: Pool) {}

  async resolveZone(point: Coordinate): Promise<ServiceZone | null> {
    const { rows } = await this.pool.query<ZoneRow>(
      `SELECT geofence_id, market_id, surge_multiplier, ST_AsGeoJSON(geom)::json AS polygon
         FROM service_zones
        WHERE ST_Covers(geom, ST_SetSRID(ST_Point($1, $2), 4326))
        ORDER BY geofence_id
        LIMIT 1`,
      [point.longitude, point.latitude],
    );
    return rows[0] ? mapZone(rows[0]) : null;
  }

  async getPricingRule(marketId: string, serviceType: ServiceType): Promise<PricingRule | null> {
    const { rows } = await this.pool.query<RuleRow>(
      `SELECT market_id, service_type, base_fare_minor, per_kilometer_minor, per_minute_minor, currency
         FROM pricing_rules WHERE market_id = $1 AND service_type = $2`,
      [marketId, serviceType],
    );
    return rows[0] ? mapRule(rows[0]) : null;
  }

  async upsertPricingRule(rule: PricingRule): Promise<PricingRule> {
    const { rows } = await this.pool.query<RuleRow>(
      `INSERT INTO pricing_rules (market_id, service_type, base_fare_minor, per_kilometer_minor, per_minute_minor, currency, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,now())
       ON CONFLICT (market_id, service_type) DO UPDATE SET
         base_fare_minor = EXCLUDED.base_fare_minor,
         per_kilometer_minor = EXCLUDED.per_kilometer_minor,
         per_minute_minor = EXCLUDED.per_minute_minor,
         currency = EXCLUDED.currency,
         updated_at = now()
       RETURNING market_id, service_type, base_fare_minor, per_kilometer_minor, per_minute_minor, currency`,
      [rule.marketId, rule.serviceType, rule.baseFare.amountMinor, rule.perKilometer.amountMinor, rule.perMinute.amountMinor, rule.baseFare.currency],
    );
    return mapRule(rows[0]);
  }

  async createGeofence(zone: Omit<ServiceZone, 'surgeMultiplier'> & { surgeMultiplier?: number }): Promise<ServiceZone> {
    const surge = zone.surgeMultiplier ?? 1;
    const wkt = toWkt(zone.polygon);
    const { rows } = await this.pool.query<ZoneRow>(
      `INSERT INTO service_zones (geofence_id, market_id, surge_multiplier, geom)
       VALUES ($1,$2,$3,ST_GeomFromText($4,4326))
       RETURNING geofence_id, market_id, surge_multiplier, ST_AsGeoJSON(geom)::json AS polygon`,
      [zone.geofenceId, zone.marketId, surge, wkt],
    );
    return mapZone(rows[0]);
  }

  async replaceGeofence(zone: Omit<ServiceZone, 'surgeMultiplier'> & { surgeMultiplier?: number }): Promise<ServiceZone> {
    const surge = zone.surgeMultiplier ?? 1;
    const wkt = toWkt(zone.polygon);
    const { rows } = await this.pool.query<ZoneRow>(
      `UPDATE service_zones SET market_id=$2, surge_multiplier=$3, geom=ST_GeomFromText($4,4326), updated_at=now()
        WHERE geofence_id=$1
       RETURNING geofence_id, market_id, surge_multiplier, ST_AsGeoJSON(geom)::json AS polygon`,
      [zone.geofenceId, zone.marketId, surge, wkt],
    );
    if (!rows[0]) throw new PricingError('not_found', 'Geofence not found.');
    return mapZone(rows[0]);
  }
}

function toWkt(polygon: readonly Coordinate[]): string {
  if (polygon.length < 4) throw new PricingError('validation_failed', 'Polygon must have at least 4 points.');
  const coords = polygon.map((p) => `${p.longitude} ${p.latitude}`).join(',');
  return `POLYGON((${coords}))`;
}