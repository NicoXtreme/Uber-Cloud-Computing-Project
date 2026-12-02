import { PricingError } from './errors.js';

export const serviceTypes = ['standard', 'premium', 'xl'] as const;
export type ServiceType = typeof serviceTypes[number];

export interface Coordinate {
  readonly latitude: number;
  readonly longitude: number;
}

export interface Money {
  readonly amountMinor: number;
  readonly currency: string;
}

export interface ServiceZone {
  readonly geofenceId: string;
  readonly marketId: string;
  readonly surgeMultiplier: number;
  readonly polygon: readonly Coordinate[];
}

export interface PricingRule {
  readonly marketId: string;
  readonly serviceType: ServiceType;
  readonly baseFare: Money;
  readonly perKilometer: Money;
  readonly perMinute: Money;
}

const EARTH_RADIUS_KM = 6371.0088;

function finite(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new PricingError('validation_failed', `${field} must be a finite number.`);
  }
  return value;
}

export function parseCoordinate(input: unknown, field: string): Coordinate {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new PricingError('validation_failed', `${field} must be an object.`);
  }
  const value = input as Record<string, unknown>;
  const latitude = finite(value.latitude, `${field}.latitude`);
  const longitude = finite(value.longitude, `${field}.longitude`);
  if (latitude < -90 || latitude > 90) {
    throw new PricingError('validation_failed', `${field}.latitude must be between -90 and 90.`);
  }
  if (longitude < -180 || longitude > 180) {
    throw new PricingError('validation_failed', `${field}.longitude must be between -180 and 180.`);
  }
  return { latitude, longitude };
}

export function parseServiceType(value: unknown): ServiceType {
  if (typeof value === 'string' && (serviceTypes as readonly string[]).includes(value)) {
    return value as ServiceType;
  }
  throw new PricingError('validation_failed', `serviceType must be one of ${serviceTypes.join(', ')}.`);
}

export function haversineDistanceKm(from: Coordinate, to: Coordinate): number {
  const toRad = (degrees: number) => (degrees * Math.PI) / 180;
  const dLat = toRad(to.latitude - from.latitude);
  const dLng = toRad(to.longitude - from.longitude);
  const lat1 = toRad(from.latitude);
  const lat2 = toRad(to.latitude);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(a)));
}

export function estimateEtaSeconds(distanceKm: number, averageSpeedKmh: number): number {
  if (averageSpeedKmh <= 0) {
    throw new PricingError('validation_failed', 'Average speed must be positive.');
  }
  return Math.max(0, Math.ceil((distanceKm / averageSpeedKmh) * 3600));
}

export function isPointInPolygon(point: Coordinate, polygon: readonly Coordinate[]): boolean {
  // Ray casting; boundary points are treated as inside for stable geofence resolution.
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i].longitude;
    const yi = polygon[i].latitude;
    const xj = polygon[j].longitude;
    const yj = polygon[j].latitude;

    const onSegment =
      ((yi > point.latitude) !== (yj > point.latitude) || yi === point.latitude || yj === point.latitude) &&
      point.longitude <= ((xj - xi) * (point.latitude - yi)) / ((yj - yi) || Number.EPSILON) + xi &&
      Math.min(xi, xj) <= point.longitude &&
      point.longitude <= Math.max(xi, xj) &&
      Math.min(yi, yj) <= point.latitude &&
      point.latitude <= Math.max(yi, yj) &&
      Math.abs((point.longitude - xi) * (yj - yi) - (point.latitude - yi) * (xj - xi)) < 1e-10;
    if (onSegment) return true;

    const intersects =
      yi > point.latitude !== yj > point.latitude &&
      point.longitude < ((xj - xi) * (point.latitude - yi)) / ((yj - yi) || Number.EPSILON) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

export function calculateFareAmountMinor(
  rule: PricingRule,
  distanceKm: number,
  durationSeconds: number,
  surgeMultiplier: number,
): number {
  const currency = rule.baseFare.currency;
  if (rule.perKilometer.currency !== currency || rule.perMinute.currency !== currency) {
    throw new PricingError('validation_failed', 'Pricing rule currencies must match.');
  }
  const base = rule.baseFare.amountMinor;
  const perKm = rule.perKilometer.amountMinor;
  const perMin = rule.perMinute.amountMinor;
  const raw = base + perKm * distanceKm + perMin * (durationSeconds / 60);
  const surged = raw * surgeMultiplier;
  return Math.max(0, Math.round(surged));
}