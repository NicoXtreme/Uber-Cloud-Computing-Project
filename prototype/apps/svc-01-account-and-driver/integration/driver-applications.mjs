import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { Buffer } from 'node:buffer';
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
import { PostgresDriverApplicationRepository } from '../dist/infrastructure/postgres-driver-application-repository.js';

const run = promisify(execFile);
const migrateScript = fileURLToPath(new URL('../scripts/migrate.mjs', import.meta.url));

process.env.SVC_01_JWT_SECRET ??= randomBytes(32).toString('hex');
process.env.SVC_01_JWT_ACCESS_TTL_SECONDS ??= '60';
process.env.SVC_01_JWT_REFRESH_TTL_SECONDS ??= '600';

const pool = createAccountPool();
const tokens = loadTokenConfig();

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
    applications: new PostgresDriverApplicationRepository(pool),
    tokens,
    checkReadiness: async () => true,
  });
  const server = app.listen(0, '127.0.0.1');
  t.after(() => new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  }));
  await once(server, 'listening');
  return `http://127.0.0.1:${server.address().port}`;
}

async function sendJson(origin, method, path, body, headers = {}) {
  return globalThis.fetch(new URL(path, origin), {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function seedDriverAndVehicle() {
  const users = new PostgresUserRepository(pool);
  const drivers = new PostgresDriverRepository(pool);
  const vehicles = new PostgresVehicleRepository(pool);
  const suffix = randomUUID().slice(0, 8);
  const driverUser = await users.insert({
    email: `driver-${suffix}@example.com`, displayName: 'Driver', passwordHash: 'h', role: 'driver',
  });
  const adminUser = await users.insert({
    email: `admin-${suffix}@example.com`, displayName: 'Admin', passwordHash: 'h', role: 'admin',
  });
  const driver = await drivers.insert({ userId: driverUser.id });
  const vehicle = await vehicles.insert({
    driverId: driver.id, plate: `plate-${suffix}`, make: 'Toyota', model: 'Yaris', year: 2024,
  });
  const driverToken = signToken(tokens, { subject: driverUser.id, role: 'driver', type: 'access' });
  const adminToken = signToken(tokens, { subject: adminUser.id, role: 'admin', type: 'access' });
  return { driverUser, adminUser, driver, vehicle, driverToken, adminToken };
}

test('end-to-end: submit, upload documents, approve — rows and audit trail land in Postgres', async (t) => {
  const origin = await withServer(t);
  const { driver, vehicle, driverToken, adminToken } = await seedDriverAndVehicle();

  const submit = await sendJson(
    origin, 'POST', '/v1/drivers/applications',
    { identityReference: 'id-ref-1', licenseReference: 'lic-ref-1', vehicleId: vehicle.id },
    { Authorization: `Bearer ${driverToken}` },
  );
  assert.equal(submit.status, 201);
  const application = await submit.json();
  assert.equal(application.driverId, driver.id);
  assert.equal(application.status, 'pending');

  const docs = await sendJson(
    origin, 'POST', `/v1/drivers/applications/${application.id}/documents`,
    { documentReferences: ['doc-1', 'doc-2'] },
    { Authorization: `Bearer ${driverToken}` },
  );
  assert.equal(docs.status, 200);
  const stored = await pool.query(
    'SELECT document_references FROM driver_applications WHERE id = $1',
    [application.id],
  );
  assert.deepEqual(stored.rows[0].document_references, ['doc-1', 'doc-2']);

  const decide = await sendJson(
    origin, 'PUT', `/v1/admin/drivers/applications/${application.id}/decision`,
    { decision: 'approved', reason: 'all checks passed' },
    { Authorization: `Bearer ${adminToken}` },
  );
  assert.equal(decide.status, 200);
  const decided = await decide.json();
  assert.equal(decided.status, 'approved');

  const driverRow = await pool.query('SELECT status FROM drivers WHERE id = $1', [driver.id]);
  assert.equal(driverRow.rows[0].status, 'approved');

  const events = await pool.query(
    `SELECT previous_status, new_status, actor_role, reason
       FROM driver_application_events
      WHERE application_id = $1
      ORDER BY created_at ASC`,
    [application.id],
  );
  assert.equal(events.rowCount, 1);
  assert.equal(events.rows[0].previous_status, 'pending');
  assert.equal(events.rows[0].new_status, 'approved');
  assert.equal(events.rows[0].actor_role, 'admin');
  assert.equal(events.rows[0].reason, 'all checks passed');
});

test('on_hold is reversible and a terminal decision returns 409 on retry', async (t) => {
  const origin = await withServer(t);
  const { vehicle, driverToken, adminToken } = await seedDriverAndVehicle();

  const submit = await sendJson(
    origin, 'POST', '/v1/drivers/applications',
    { identityReference: 'id-2', licenseReference: 'lic-2', vehicleId: vehicle.id },
    { Authorization: `Bearer ${driverToken}` },
  );
  const application = await submit.json();

  const hold = await sendJson(
    origin, 'PUT', `/v1/admin/drivers/applications/${application.id}/decision`,
    { decision: 'on_hold', reason: 'missing paperwork' },
    { Authorization: `Bearer ${adminToken}` },
  );
  assert.equal(hold.status, 200);

  const approve = await sendJson(
    origin, 'PUT', `/v1/admin/drivers/applications/${application.id}/decision`,
    { decision: 'approved' },
    { Authorization: `Bearer ${adminToken}` },
  );
  assert.equal(approve.status, 200);

  const retry = await sendJson(
    origin, 'PUT', `/v1/admin/drivers/applications/${application.id}/decision`,
    { decision: 'rejected' },
    { Authorization: `Bearer ${adminToken}` },
  );
  assert.equal(retry.status, 409);

  const events = await pool.query(
    'SELECT previous_status, new_status FROM driver_application_events WHERE application_id = $1 ORDER BY created_at ASC',
    [application.id],
  );
  assert.equal(events.rowCount, 2);
  assert.equal(events.rows[0].new_status, 'on_hold');
  assert.equal(events.rows[1].previous_status, 'on_hold');
  assert.equal(events.rows[1].new_status, 'approved');
});

test('submitting a second active application is 409 due to the active-unique constraint', async (t) => {
  const origin = await withServer(t);
  const { vehicle, driverToken } = await seedDriverAndVehicle();

  const first = await sendJson(
    origin, 'POST', '/v1/drivers/applications',
    { identityReference: 'id-a', licenseReference: 'lic-a', vehicleId: vehicle.id },
    { Authorization: `Bearer ${driverToken}` },
  );
  assert.equal(first.status, 201);

  const second = await sendJson(
    origin, 'POST', '/v1/drivers/applications',
    { identityReference: 'id-b', licenseReference: 'lic-b', vehicleId: vehicle.id },
    { Authorization: `Bearer ${driverToken}` },
  );
  assert.equal(second.status, 409);
});

test('non-admin tokens cannot apply a decision; non-driver tokens cannot submit', async (t) => {
  const origin = await withServer(t);
  const { vehicle, driverToken, adminToken, driver } = await seedDriverAndVehicle();

  const submitAsAdmin = await sendJson(
    origin, 'POST', '/v1/drivers/applications',
    { identityReference: 'id-3', licenseReference: 'lic-3', vehicleId: vehicle.id },
    { Authorization: `Bearer ${adminToken}` },
  );
  assert.equal(submitAsAdmin.status, 403);

  const created = await (await sendJson(
    origin, 'POST', '/v1/drivers/applications',
    { identityReference: 'id-4', licenseReference: 'lic-4', vehicleId: vehicle.id },
    { Authorization: `Bearer ${driverToken}` },
  )).json();
  assert.equal(created.driverId, driver.id);

  const decideAsDriver = await sendJson(
    origin, 'PUT', `/v1/admin/drivers/applications/${created.id}/decision`,
    { decision: 'approved' },
    { Authorization: `Bearer ${driverToken}` },
  );
  assert.equal(decideAsDriver.status, 403);
});

test('audit trail embeds the acting admin subject', async (t) => {
  const origin = await withServer(t);
  const { vehicle, driverToken, adminToken, adminUser } = await seedDriverAndVehicle();

  const created = await (await sendJson(
    origin, 'POST', '/v1/drivers/applications',
    { identityReference: 'id-5', licenseReference: 'lic-5', vehicleId: vehicle.id },
    { Authorization: `Bearer ${driverToken}` },
  )).json();

  await sendJson(
    origin, 'PUT', `/v1/admin/drivers/applications/${created.id}/decision`,
    { decision: 'rejected', reason: 'missing license' },
    { Authorization: `Bearer ${adminToken}` },
  );

  const { rows } = await pool.query(
    'SELECT actor_id FROM driver_application_events WHERE application_id = $1',
    [created.id],
  );
  assert.equal(rows[0].actor_id, adminUser.id);

  // Sanity: the admin subject matches the JWT subject.
  const decoded = JSON.parse(Buffer.from(adminToken.split('.')[1], 'base64url').toString('utf8'));
  assert.equal(decoded.sub, adminUser.id);
});
