import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import process from 'node:process';
import test, { before, after } from 'node:test';
import { fileURLToPath, URL } from 'node:url';
import { promisify } from 'node:util';
import { createApp } from '../dist/app.js';
import { loadTokenConfig, signToken } from '../dist/auth/jwt.js';
import { createAccountPool } from '../dist/infrastructure/postgres.js';
import { PostgresUserRepository } from '../dist/infrastructure/postgres-user-repository.js';
import { PostgresDriverRepository } from '../dist/infrastructure/postgres-driver-repository.js';
import { PostgresVehicleRepository } from '../dist/infrastructure/postgres-vehicle-repository.js';

const run = promisify(execFile);
const migrateScript = fileURLToPath(new URL('../scripts/migrate.mjs', import.meta.url));

process.env.SVC_01_JWT_SECRET ??= randomBytes(32).toString('hex');
process.env.SVC_01_JWT_ACCESS_TTL_SECONDS ??= '60';
process.env.SVC_01_JWT_REFRESH_TTL_SECONDS ??= '600';

const pool = createAccountPool();
const tokens = loadTokenConfig();
const serviceToken = signToken(tokens, { subject: 'svc-03', role: 'service', type: 'service' });

before(async () => {
  await run(process.execPath, [migrateScript], { timeout: 15_000, env: process.env });
});

after(async () => {
  await pool.end();
});

async function withServer(t) {
  await pool.query(
    'TRUNCATE TABLE driver_application_events, driver_applications, vehicles, drivers, users RESTART IDENTITY CASCADE',
  );
  const app = createApp({
    users: new PostgresUserRepository(pool),
    drivers: new PostgresDriverRepository(pool),
    vehicles: new PostgresVehicleRepository(pool),
    tokens,
    checkReadiness: async () => true,
  });
  const server = app.listen(0, '127.0.0.1');
  t.after(() => new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  }));
  await once(server, 'listening');
  return `http://127.0.0.1:${server.address().port}`;
}

async function seedDriver({ status, withVehicle }) {
  const users = new PostgresUserRepository(pool);
  const drivers = new PostgresDriverRepository(pool);
  const vehicles = new PostgresVehicleRepository(pool);
  const suffix = randomUUID().slice(0, 8);
  const user = await users.insert({
    email: `d-${suffix}@example.com`, displayName: 'Driver', passwordHash: 'h', role: 'driver',
  });
  const driver = await drivers.insert({ userId: user.id, status });
  if (withVehicle) {
    await vehicles.insert({
      driverId: driver.id, plate: `PL${suffix}`, make: 'Toyota', model: 'Yaris', year: 2024,
    });
  }
  return driver;
}

test('integration: approved driver with vehicle is eligible; suspended (rejected) driver is not', async (t) => {
  const origin = await withServer(t);

  const approved = await seedDriver({ status: 'approved', withVehicle: true });
  const approvedResponse = await globalThis.fetch(
    new URL(`/v1/internal/drivers/${approved.id}/eligibility`, origin),
    { headers: { Authorization: `Bearer ${serviceToken}` } },
  );
  assert.equal(approvedResponse.status, 200);
  const approvedBody = await approvedResponse.json();
  assert.equal(approvedBody.driverId, approved.id);
  assert.equal(approvedBody.eligible, true);

  const rejected = await seedDriver({ status: 'rejected', withVehicle: true });
  const rejectedResponse = await globalThis.fetch(
    new URL(`/v1/internal/drivers/${rejected.id}/eligibility`, origin),
    { headers: { Authorization: `Bearer ${serviceToken}` } },
  );
  assert.equal(rejectedResponse.status, 200);
  const rejectedBody = await rejectedResponse.json();
  assert.equal(rejectedBody.eligible, false);
});

test('integration: unknown driver returns 404', async (t) => {
  const origin = await withServer(t);
  const response = await globalThis.fetch(
    new URL(`/v1/internal/drivers/${randomUUID()}/eligibility`, origin),
    { headers: { Authorization: `Bearer ${serviceToken}` } },
  );
  assert.equal(response.status, 404);
});
