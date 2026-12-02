import assert from 'node:assert/strict';
import test from 'node:test';
import {
  calculateFareAmountMinor,
  estimateEtaSeconds,
  haversineDistanceKm,
  isPointInPolygon,
} from '../dist/domain/pricing.js';

test('haversine distance is reproducible for known coordinates', () => {
  const bogota = { latitude: 4.711, longitude: -74.0721 };
  const medellin = { latitude: 6.2442, longitude: -75.5812 };
  const km = haversineDistanceKm(bogota, medellin);
  assert.ok(km > 238 && km < 245, `expected ~240km, got ${km}`);
});

test('ETA is derived from distance and configurable speed', () => {
  assert.equal(estimateEtaSeconds(24, 24), 3600);
  assert.equal(estimateEtaSeconds(12, 24), 1800);
});

test('fare applies base, distance, time, surge and monetary rounding', () => {
  const rule = {
    marketId: 'mkt',
    serviceType: 'standard',
    baseFare: { amountMinor: 450000, currency: 'COP' },
    perKilometer: { amountMinor: 120000, currency: 'COP' },
    perMinute: { amountMinor: 2500, currency: 'COP' },
  };
  const amount = calculateFareAmountMinor(rule, 10, 1200, 1.2); // 10km, 20min
  // raw = 450000 + 1200000 + 50000 = 1700000; surged = 2040000
  assert.equal(amount, 2040000);
});

test('point in polygon includes border and excludes outside points', () => {
  const polygon = [
    { latitude: 0, longitude: 0 },
    { latitude: 0, longitude: 1 },
    { latitude: 1, longitude: 1 },
    { latitude: 1, longitude: 0 },
  ];
  assert.equal(isPointInPolygon({ latitude: 0.5, longitude: 0.5 }, polygon), true);
  assert.equal(isPointInPolygon({ latitude: 0, longitude: 0.5 }, polygon), true);
  assert.equal(isPointInPolygon({ latitude: 1.5, longitude: 0.5 }, polygon), false);
});