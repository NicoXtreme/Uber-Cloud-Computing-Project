import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { URL } from 'node:url';
import { createApp } from '../dist/app.js';
import { signToken } from '../dist/auth/jwt.js';
import { createInMemoryUsers, createTokenConfig } from '../test-support/in-memory-users.mjs';
import {
  createInMemoryDriverApplications,
  createInMemoryDrivers,
  createInMemoryVehicles,
} from '../test-support/in-memory-driver-applications.mjs';

async function setup(t) {
  const users = createInMemoryUsers();
  const drivers = createInMemoryDrivers();
  const vehicles = createInMemoryVehicles();
  const applications = createInMemoryDriverApplications({ drivers });
  const tokens = createTokenConfig();

  const app = createApp({ users, drivers, vehicles, applications, tokens, checkReadiness: async () => true });
  const server = app.listen(0, '127.0.0.1');
  t.after(() => new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  }));
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;

  const serviceToken = signToken(tokens, { subject: 'svc-03', role: 'service', type: 'service' });
  return { origin, users, drivers, vehicles, applications, tokens, serviceToken };
}

async function seedDriver(users, drivers, vehicles, { status, withVehicle = true, email = 'd@example.com' }) {
  const user = await users.insert({
    email, displayName: 'Driver', passwordHash: 'h', role: 'driver',
  });
  const driver = await drivers.insert({ userId: user.id });
  if (status !== 'pending') drivers.__setStatus(driver.id, status);
  if (withVehicle) {
    await vehicles.insert({
      driverId: driver.id, plate: `PL-${driver.id.slice(0, 4)}`, make: 'Toyota', model: 'Yaris', year: 2024,
    });
  }
  return driver;
}

test('GET /v1/internal/drivers/:driverId/eligibility accepts an approved driver with a vehicle', async (t) => {
  const { origin, users, drivers, vehicles, serviceToken } = await setup(t);
  const driver = await seedDriver(users, drivers, vehicles, { status: 'approved' });
  const response = await globalThis.fetch(new URL(`/v1/internal/drivers/${driver.id}/eligibility`, origin), {
    headers: { Authorization: `Bearer ${serviceToken}` },
  });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.driverId, driver.id);
  assert.equal(body.eligible, true);
});

test('rejects an approved driver that has no vehicle', async (t) => {
  const { origin, users, drivers, vehicles, serviceToken } = await setup(t);
  const driver = await seedDriver(users, drivers, vehicles, { status: 'approved', withVehicle: false });
  const response = await globalThis.fetch(new URL(`/v1/internal/drivers/${driver.id}/eligibility`, origin), {
    headers: { Authorization: `Bearer ${serviceToken}` },
  });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.eligible, false);
});

test('rejects drivers in non-approved states (pending, on_hold, rejected)', async (t) => {
  const { origin, users, drivers, vehicles, serviceToken } = await setup(t);
  for (const status of ['pending', 'on_hold', 'rejected']) {
    const driver = await seedDriver(users, drivers, vehicles, { status, email: `${status}@example.com` });
    const response = await globalThis.fetch(new URL(`/v1/internal/drivers/${driver.id}/eligibility`, origin), {
      headers: { Authorization: `Bearer ${serviceToken}` },
    });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.eligible, false, `expected ineligible for ${status}`);
  }
});

test('returns 404 for an unknown driver id', async (t) => {
  const { origin, serviceToken } = await setup(t);
  const response = await globalThis.fetch(new URL('/v1/internal/drivers/unknown-id/eligibility', origin), {
    headers: { Authorization: `Bearer ${serviceToken}` },
  });
  assert.equal(response.status, 404);
});

test('requires a bearer token; missing header returns 401 with WWW-Authenticate', async (t) => {
  const { origin, users, drivers, vehicles } = await setup(t);
  const driver = await seedDriver(users, drivers, vehicles, { status: 'approved' });
  const response = await globalThis.fetch(new URL(`/v1/internal/drivers/${driver.id}/eligibility`, origin));
  assert.equal(response.status, 401);
  assert.equal(response.headers.get('www-authenticate'), 'Bearer');
});

test('rejects user access tokens (wrong typ) with 401', async (t) => {
  const { origin, users, drivers, vehicles, tokens } = await setup(t);
  const driver = await seedDriver(users, drivers, vehicles, { status: 'approved' });
  const accessToken = signToken(tokens, { subject: 'user-1', role: 'admin', type: 'access' });
  const response = await globalThis.fetch(new URL(`/v1/internal/drivers/${driver.id}/eligibility`, origin), {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  assert.equal(response.status, 401);
});

test('rejects a service token signed with a different secret', async (t) => {
  const { origin, users, drivers, vehicles, tokens } = await setup(t);
  const driver = await seedDriver(users, drivers, vehicles, { status: 'approved' });
  const foreign = signToken(
    { ...tokens, secret: 'other-secret-'.padEnd(32, 'x') },
    { subject: 'svc-03', role: 'service', type: 'service' },
  );
  const response = await globalThis.fetch(new URL(`/v1/internal/drivers/${driver.id}/eligibility`, origin), {
    headers: { Authorization: `Bearer ${foreign}` },
  });
  assert.equal(response.status, 401);
});

test('rejects expired service tokens with 401', async (t) => {
  const { origin, users, drivers, vehicles, tokens } = await setup(t);
  const driver = await seedDriver(users, drivers, vehicles, { status: 'approved' });
  const expired = signToken(tokens, {
    subject: 'svc-03', role: 'service', type: 'service', ttlSeconds: 1,
    now: new Date(Date.now() - 10_000),
  });
  const response = await globalThis.fetch(new URL(`/v1/internal/drivers/${driver.id}/eligibility`, origin), {
    headers: { Authorization: `Bearer ${expired}` },
  });
  assert.equal(response.status, 401);
});
