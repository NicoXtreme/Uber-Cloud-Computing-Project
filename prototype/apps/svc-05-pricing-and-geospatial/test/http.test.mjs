import assert from 'node:assert/strict';
import test from 'node:test';
import { createApp } from '../dist/app.js';
import { PricingService, createSeedRepository } from '../dist/domain/pricing-service.js';

function buildApp() {
  const service = new PricingService(createSeedRepository(), {
    now: () => new Date('2026-11-25T14:00:00Z'),
    quoteTtlSeconds: 300,
    averageSpeedKmh: 24,
  });
  return createApp(service);
}

test('GET /v1/estimates returns reproducible quote for valid coordinates', async () => {
  const app = buildApp();
  const server = app.listen(0);
  const { port } = server.address();
  try {
    const res = await globalThis.fetch(
      `http://127.0.0.1:${port}/v1/estimates?pickupLat=4.711&pickupLng=-74.0721&destinationLat=4.65&destinationLng=-74.08&serviceType=standard`,
    );
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.match(body.quoteId, /^quote_/);
    assert.equal(body.fare.currency, 'COP');
    assert.ok(body.fare.amountMinor > 0);
    assert.ok(body.etaSeconds >= 0);
    assert.equal(body.expiresAt, '2026-11-25T14:05:00.000Z');

    const res2 = await globalThis.fetch(
      `http://127.0.0.1:${port}/v1/estimates?pickupLat=4.711&pickupLng=-74.0721&destinationLat=4.65&destinationLng=-74.08&serviceType=standard`,
    );
    const body2 = await res2.json();
    assert.equal(body2.fare.amountMinor, body.fare.amountMinor);
    assert.equal(body2.etaSeconds, body.etaSeconds);
  } finally {
    server.close();
  }
});

test('GET /v1/estimates returns contract error for invalid coordinate', async () => {
  const app = buildApp();
  const server = app.listen(0);
  const { port } = server.address();
  try {
    const res = await globalThis.fetch(
      `http://127.0.0.1:${port}/v1/estimates?pickupLat=999&pickupLng=-74.0721&destinationLat=4.65&destinationLng=-74.08&serviceType=standard`,
    );
    assert.equal(res.status, 422);
    const body = await res.json();
    assert.equal(body.error.code, 'VALIDATION_FAILED');
    assert.ok(body.error.requestId);
    assert.ok(body.error.correlationId);
  } finally {
    server.close();
  }
});

test('GET /v1/estimates returns 404 outside service area', async () => {
  const app = buildApp();
  const server = app.listen(0);
  const { port } = server.address();
  try {
    const res = await globalThis.fetch(
      `http://127.0.0.1:${port}/v1/estimates?pickupLat=40.7128&pickupLng=-74.006&destinationLat=40.73&destinationLng=-74.0&serviceType=standard`,
    );
    assert.equal(res.status, 404);
    const body = await res.json();
    assert.equal(body.error.code, 'NOT_FOUND');
  } finally {
    server.close();
  }
});