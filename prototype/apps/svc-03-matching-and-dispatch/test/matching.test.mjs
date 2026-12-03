import assert from 'node:assert/strict';
import test from 'node:test';
import { createApp } from '../dist/app.js';
import { InMemoryAvailabilityStore } from './support/in-memory-availability-store.mjs';

test('GET /v1/candidates ranks nearby drivers by distance with stable tie-break and excludes out-of-radius', async () => {
  const store = new InMemoryAvailabilityStore();
  await store.setAvailable('driver-b', { latitude: 4.6105, longitude: -74.0817 }, 60); // closer
  await store.setAvailable('driver-a', { latitude: 4.6105, longitude: -74.0817 }, 60); // same spot, tie-break by id
  await store.setAvailable('driver-c', { latitude: 4.65, longitude: -74.0817 }, 60);   // farther
  await store.setAvailable('driver-far', { latitude: 4.9, longitude: -74.0817 }, 60);  // outside

  const app = createApp({ availabilityStore: store });
  const server = app.listen(0);
  const { port } = server.address();
  try {
    const res = await globalThis.fetch(`http://127.0.0.1:${port}/v1/candidates?latitude=4.6097&longitude=-74.0817&radiusKm=5&limit=3`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.deepEqual(body.candidates.map((c) => c.driverId), ['driver-a', 'driver-b', 'driver-c']);
    assert.ok(body.candidates.every((c) => c.distanceKm <= 5));
  } finally { server.close(); }
});