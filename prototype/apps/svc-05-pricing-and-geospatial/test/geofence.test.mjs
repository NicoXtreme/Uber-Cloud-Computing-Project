import assert from 'node:assert/strict';
import test from 'node:test';
import { createSeedRepository, PricingService } from '../dist/domain/pricing-service.js';

test('geofence resolution is reproducible for inside, outside and border points', async () => {
  const service = new PricingService(createSeedRepository());
  const inside = await service.resolveGeofence({ latitude: 4.65, longitude: -74.08 });
  assert.equal(inside.geofenceId, 'gf_bogota_center');
  assert.equal(inside.marketId, 'mkt_bogota');

  const border = await service.resolveGeofence({ latitude: 4.75, longitude: -74.08 });
  assert.equal(border.geofenceId, 'gf_bogota_center');

  await assert.rejects(
    () => service.resolveGeofence({ latitude: 0, longitude: 0 }),
    (e) => e && e.code === 'not_found',
  );
});

test('surge multiplier is returned by zone and bounded by repository rules', async () => {
  const repo = createSeedRepository();
  const service = new PricingService(repo);
  const surge = await service.getSurge({ latitude: 4.65, longitude: -74.08 });
  assert.equal(surge.multiplier, 1.2);

  await assert.rejects(
    () => repo.createGeofence({
      geofenceId: 'bad', marketId: 'm', surgeMultiplier: 11,
      polygon: [{latitude:0,longitude:0},{latitude:0,longitude:1},{latitude:1,longitude:1},{latitude:1,longitude:0}],
    }),
    (e) => e && e.code === 'validation_failed',
  );
});