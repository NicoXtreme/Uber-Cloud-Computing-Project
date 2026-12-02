import assert from 'node:assert/strict';
import test from 'node:test';
import {
  calculateFareAmountMinor,
  estimateEtaSeconds,
  haversineDistanceKm,
} from '../dist/domain/pricing.js';

const fixtures = [
  {
    name: 'Bogota-Medellin',
    from: { latitude: 4.711, longitude: -74.0721 },
    to: { latitude: 6.2442, longitude: -75.5812 },
    distanceKm: { min: 238, max: 245 },
    speedKmh: 60,
    etaSeconds: { min: 14280, max: 14700 },
  },
  {
    name: 'same point',
    from: { latitude: 4.65, longitude: -74.08 },
    to: { latitude: 4.65, longitude: -74.08 },
    distanceKm: { min: 0, max: 0.000001 },
    speedKmh: 24,
    etaSeconds: { min: 0, max: 1 },
  },
];

test('distance fixtures reproduce Haversine within defined tolerances', () => {
  for (const f of fixtures) {
    const km = haversineDistanceKm(f.from, f.to);
    assert.ok(km >= f.distanceKm.min && km <= f.distanceKm.max, `${f.name}: ${km}`);
  }
});

test('ETA fixtures reproduce configurable-speed ETA within defined tolerances', () => {
  for (const f of fixtures) {
    const km = haversineDistanceKm(f.from, f.to);
    const eta = estimateEtaSeconds(km, f.speedKmh);
    assert.ok(eta >= f.etaSeconds.min && eta <= f.etaSeconds.max, `${f.name}: ${eta}`);
  }
});

test('fare fixture reproduces base+distance+time+surge with monetary rounding', () => {
  const rule = {
    marketId: 'mkt_bogota',
    serviceType: 'standard',
    baseFare: { amountMinor: 450000, currency: 'COP' },
    perKilometer: { amountMinor: 120000, currency: 'COP' },
    perMinute: { amountMinor: 2500, currency: 'COP' },
  };
  const cases = [
    { distanceKm: 10, durationSeconds: 1200, surge: 1, expected: 1700000 },
    { distanceKm: 10, durationSeconds: 1200, surge: 1.2, expected: 2040000 },
    { distanceKm: 0, durationSeconds: 0, surge: 1, expected: 450000 },
  ];
  for (const c of cases) {
    const amount = calculateFareAmountMinor(rule, c.distanceKm, c.durationSeconds, c.surge);
    assert.equal(amount, c.expected);
  }
});