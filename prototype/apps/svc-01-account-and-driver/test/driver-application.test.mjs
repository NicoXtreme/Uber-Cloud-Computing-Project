import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { URL } from 'node:url';
import { createApp } from '../dist/app.js';
import { signToken } from '../dist/auth/jwt.js';
import {
  canTransition,
  isTerminalStatus,
  normalizeDecision,
  normalizeNewDriverApplication,
} from '../dist/domain/driver-application.js';
import { AccountRepositoryError } from '../dist/domain/errors.js';
import { createInMemoryUsers, createTokenConfig } from '../test-support/in-memory-users.mjs';
import {
  createInMemoryDriverApplications,
  createInMemoryDrivers,
  createInMemoryVehicles,
} from '../test-support/in-memory-driver-applications.mjs';

function assertValidation(fn) {
  assert.throws(fn, (error) => error instanceof AccountRepositoryError && error.code === 'validation_failed');
}

test('state machine: pending and on_hold can reach any decision; approved and rejected are terminal', () => {
  assert.equal(isTerminalStatus('approved'), true);
  assert.equal(isTerminalStatus('rejected'), true);
  assert.equal(isTerminalStatus('pending'), false);
  assert.equal(isTerminalStatus('on_hold'), false);
  assert.equal(canTransition('pending', 'approved'), true);
  assert.equal(canTransition('pending', 'on_hold'), true);
  assert.equal(canTransition('pending', 'rejected'), true);
  assert.equal(canTransition('on_hold', 'approved'), true);
  assert.equal(canTransition('approved', 'rejected'), false);
  assert.equal(canTransition('rejected', 'on_hold'), false);
});

test('normalizeNewDriverApplication rejects malformed resource identifiers', () => {
  assertValidation(() => normalizeNewDriverApplication({
    driverId: '', vehicleId: 'veh-1', identityReference: 'id-1', licenseReference: 'lic-1',
  }));
  assertValidation(() => normalizeNewDriverApplication({
    driverId: 'd-1', vehicleId: 'veh 1', identityReference: 'id-1', licenseReference: 'lic-1',
  }));
  const ok = normalizeNewDriverApplication({
    driverId: ' d-1 ', vehicleId: 'veh-1', identityReference: 'id-1', licenseReference: 'lic-1',
  });
  assert.equal(ok.driverId, 'd-1');
});

test('normalizeDecision trims reason and rejects invalid decisions', () => {
  assertValidation(() => normalizeDecision({
    decision: 'cancelled', actorId: 'a', actorRole: 'admin',
  }));
  const ok = normalizeDecision({
    decision: 'approved', actorId: 'a', actorRole: 'admin', reason: '  rubric met  ',
  });
  assert.equal(ok.reason, 'rubric met');
  assert.equal(ok.decision, 'approved');
  const empty = normalizeDecision({
    decision: 'rejected', actorId: 'a', actorRole: 'admin', reason: '   ',
  });
  assert.equal(empty.reason, null);
});

async function setup(t, { driverStatus = 'pending' } = {}) {
  const users = createInMemoryUsers();
  const drivers = createInMemoryDrivers();
  const vehicles = createInMemoryVehicles();
  const applications = createInMemoryDriverApplications({ drivers });
  const tokens = createTokenConfig();

  const driverUser = await users.insert({
    email: 'driver@example.com', displayName: 'Driver', passwordHash: 'h', role: 'driver',
  });
  const adminUser = await users.insert({
    email: 'admin@example.com', displayName: 'Admin', passwordHash: 'h', role: 'admin',
  });
  const strangerUser = await users.insert({
    email: 'stranger@example.com', displayName: 'Other', passwordHash: 'h', role: 'driver',
  });
  const driver = await drivers.insert({ userId: driverUser.id });
  if (driverStatus !== 'pending') drivers.__setStatus(driver.id, driverStatus);
  const vehicle = await vehicles.insert({
    driverId: driver.id, plate: 'ABC-123', make: 'Toyota', model: 'Yaris', year: 2024,
  });

  const app = createApp({ users, drivers, vehicles, applications, tokens, checkReadiness: async () => true });
  const server = app.listen(0, '127.0.0.1');
  t.after(() => new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  }));
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;

  const driverToken = signToken(tokens, { subject: driverUser.id, role: 'driver', type: 'access' });
  const adminToken = signToken(tokens, { subject: adminUser.id, role: 'admin', type: 'access' });
  const strangerToken = signToken(tokens, { subject: strangerUser.id, role: 'driver', type: 'access' });

  return {
    origin, users, drivers, vehicles, applications, tokens,
    driverUser, adminUser, strangerUser, driver, vehicle,
    driverToken, adminToken, strangerToken,
  };
}

async function sendJson(origin, method, path, body, headers = {}) {
  return globalThis.fetch(new URL(path, origin), {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

const validBody = (vehicleId) => ({
  identityReference: 'id-abc-1', licenseReference: 'lic-xyz-9', vehicleId,
});

test('POST /v1/drivers/applications creates a pending application for the authenticated driver', async (t) => {
  const { origin, driver, vehicle, driverToken, applications } = await setup(t);
  const response = await sendJson(origin, 'POST', '/v1/drivers/applications', validBody(vehicle.id), {
    Authorization: `Bearer ${driverToken}`,
  });
  assert.equal(response.status, 201);
  const body = await response.json();
  assert.equal(body.driverId, driver.id);
  assert.equal(body.status, 'pending');
  assert.ok(typeof body.id === 'string' && body.id.length > 0);

  const stored = await applications.findById(body.id);
  assert.equal(stored.status, 'pending');
  assert.equal(stored.vehicleId, vehicle.id);
});

test('POST /v1/drivers/applications rejects non-driver tokens and missing bearer', async (t) => {
  const { origin, vehicle, adminToken } = await setup(t);
  const forbidden = await sendJson(origin, 'POST', '/v1/drivers/applications', validBody(vehicle.id), {
    Authorization: `Bearer ${adminToken}`,
  });
  assert.equal(forbidden.status, 403);

  const unauth = await sendJson(origin, 'POST', '/v1/drivers/applications', validBody(vehicle.id));
  assert.equal(unauth.status, 401);
  assert.equal(unauth.headers.get('www-authenticate'), 'Bearer');
});

test('POST /v1/drivers/applications refuses unknown vehicles with 422 and foreign vehicles with 403', async (t) => {
  const { origin, driverToken, strangerToken, vehicle } = await setup(t);
  const unknown = await sendJson(
    origin, 'POST', '/v1/drivers/applications',
    { identityReference: 'id-1', licenseReference: 'lic-1', vehicleId: 'veh-missing' },
    { Authorization: `Bearer ${driverToken}` },
  );
  assert.equal(unknown.status, 422);
  const unknownBody = await unknown.json();
  assert.equal(unknownBody.error.details[0].path, 'vehicleId');

  // A different driver trying to use the first driver's vehicle.
  const foreign = await sendJson(origin, 'POST', '/v1/drivers/applications', validBody(vehicle.id), {
    Authorization: `Bearer ${strangerToken}`,
  });
  assert.equal(foreign.status, 403);
});

test('POST /v1/drivers/applications surfaces malformed body as 422', async (t) => {
  const { origin, driverToken, vehicle } = await setup(t);
  const response = await sendJson(
    origin, 'POST', '/v1/drivers/applications',
    { identityReference: '', licenseReference: 'lic-1', vehicleId: vehicle.id },
    { Authorization: `Bearer ${driverToken}` },
  );
  assert.equal(response.status, 422);
  const body = await response.json();
  assert.equal(body.error.code, 'VALIDATION_FAILED');
  assert.equal(body.error.details[0].path, 'identityReference');
});

test('POST /v1/drivers/applications refuses a second active application for the same driver with 409', async (t) => {
  const { origin, driverToken, vehicle } = await setup(t);
  const first = await sendJson(origin, 'POST', '/v1/drivers/applications', validBody(vehicle.id), {
    Authorization: `Bearer ${driverToken}`,
  });
  assert.equal(first.status, 201);
  const second = await sendJson(origin, 'POST', '/v1/drivers/applications', validBody(vehicle.id), {
    Authorization: `Bearer ${driverToken}`,
  });
  assert.equal(second.status, 409);
});

test('POST /v1/drivers/applications/:id/documents replaces documents and 403s for non-owners', async (t) => {
  const { origin, driverToken, strangerToken, vehicle, applications } = await setup(t);
  const created = await (await sendJson(origin, 'POST', '/v1/drivers/applications', validBody(vehicle.id), {
    Authorization: `Bearer ${driverToken}`,
  })).json();

  const response = await sendJson(
    origin, 'POST', `/v1/drivers/applications/${created.id}/documents`,
    { documentReferences: ['doc-1', 'doc-2'] },
    { Authorization: `Bearer ${driverToken}` },
  );
  assert.equal(response.status, 200);

  const stored = await applications.findById(created.id);
  assert.deepEqual([...stored.documentReferences], ['doc-1', 'doc-2']);

  const forbidden = await sendJson(
    origin, 'POST', `/v1/drivers/applications/${created.id}/documents`,
    { documentReferences: ['doc-3'] },
    { Authorization: `Bearer ${strangerToken}` },
  );
  assert.equal(forbidden.status, 403);

  const empty = await sendJson(
    origin, 'POST', `/v1/drivers/applications/${created.id}/documents`,
    { documentReferences: [] },
    { Authorization: `Bearer ${driverToken}` },
  );
  assert.equal(empty.status, 422);
});

test('GET /v1/drivers/applications/:id returns 200 for owner or admin, 403 otherwise, 404 if missing', async (t) => {
  const { origin, driverToken, adminToken, strangerToken, vehicle } = await setup(t);
  const created = await (await sendJson(origin, 'POST', '/v1/drivers/applications', validBody(vehicle.id), {
    Authorization: `Bearer ${driverToken}`,
  })).json();

  const asOwner = await globalThis.fetch(new URL(`/v1/drivers/applications/${created.id}`, origin), {
    headers: { Authorization: `Bearer ${driverToken}` },
  });
  assert.equal(asOwner.status, 200);

  const asAdmin = await globalThis.fetch(new URL(`/v1/drivers/applications/${created.id}`, origin), {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  assert.equal(asAdmin.status, 200);

  const asStranger = await globalThis.fetch(new URL(`/v1/drivers/applications/${created.id}`, origin), {
    headers: { Authorization: `Bearer ${strangerToken}` },
  });
  assert.equal(asStranger.status, 403);

  const missing = await globalThis.fetch(new URL(`/v1/drivers/applications/unknown-id`, origin), {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  assert.equal(missing.status, 404);
});

test('PUT /v1/admin/drivers/applications/:id/decision requires admin and updates driver status', async (t) => {
  const { origin, driverToken, adminToken, vehicle, drivers, driver, applications } = await setup(t);
  const created = await (await sendJson(origin, 'POST', '/v1/drivers/applications', validBody(vehicle.id), {
    Authorization: `Bearer ${driverToken}`,
  })).json();

  const asDriver = await sendJson(
    origin, 'PUT', `/v1/admin/drivers/applications/${created.id}/decision`,
    { decision: 'approved' },
    { Authorization: `Bearer ${driverToken}` },
  );
  assert.equal(asDriver.status, 403);

  const unauth = await sendJson(
    origin, 'PUT', `/v1/admin/drivers/applications/${created.id}/decision`,
    { decision: 'approved' },
  );
  assert.equal(unauth.status, 401);

  const invalid = await sendJson(
    origin, 'PUT', `/v1/admin/drivers/applications/${created.id}/decision`,
    { decision: 'cancelled' },
    { Authorization: `Bearer ${adminToken}` },
  );
  assert.equal(invalid.status, 422);

  const ok = await sendJson(
    origin, 'PUT', `/v1/admin/drivers/applications/${created.id}/decision`,
    { decision: 'approved', reason: 'docs look good' },
    { Authorization: `Bearer ${adminToken}` },
  );
  assert.equal(ok.status, 200);
  const payload = await ok.json();
  assert.equal(payload.status, 'approved');

  const stored = await applications.findById(created.id);
  assert.equal(stored.status, 'approved');
  const updatedDriver = await drivers.findById(driver.id);
  assert.equal(updatedDriver.status, 'approved');

  const events = await applications.listEvents(created.id);
  assert.equal(events.length, 1);
  assert.equal(events[0].previousStatus, 'pending');
  assert.equal(events[0].newStatus, 'approved');
  assert.equal(events[0].actorRole, 'admin');
  assert.equal(events[0].reason, 'docs look good');
});

test('PUT /v1/admin/drivers/applications/:id/decision is 409 after a terminal decision and 404 for unknown ids', async (t) => {
  const { origin, driverToken, adminToken, vehicle } = await setup(t);
  const created = await (await sendJson(origin, 'POST', '/v1/drivers/applications', validBody(vehicle.id), {
    Authorization: `Bearer ${driverToken}`,
  })).json();

  const first = await sendJson(
    origin, 'PUT', `/v1/admin/drivers/applications/${created.id}/decision`,
    { decision: 'rejected' },
    { Authorization: `Bearer ${adminToken}` },
  );
  assert.equal(first.status, 200);

  const second = await sendJson(
    origin, 'PUT', `/v1/admin/drivers/applications/${created.id}/decision`,
    { decision: 'approved' },
    { Authorization: `Bearer ${adminToken}` },
  );
  assert.equal(second.status, 409);

  const missing = await sendJson(
    origin, 'PUT', `/v1/admin/drivers/applications/unknown/decision`,
    { decision: 'approved' },
    { Authorization: `Bearer ${adminToken}` },
  );
  assert.equal(missing.status, 404);
});

test('on_hold is a reversible transition from pending', async (t) => {
  const { origin, driverToken, adminToken, vehicle, applications } = await setup(t);
  const created = await (await sendJson(origin, 'POST', '/v1/drivers/applications', validBody(vehicle.id), {
    Authorization: `Bearer ${driverToken}`,
  })).json();

  const hold = await sendJson(
    origin, 'PUT', `/v1/admin/drivers/applications/${created.id}/decision`,
    { decision: 'on_hold', reason: 'missing paperwork' },
    { Authorization: `Bearer ${adminToken}` },
  );
  assert.equal(hold.status, 200);
  assert.equal((await hold.json()).status, 'on_hold');

  const approved = await sendJson(
    origin, 'PUT', `/v1/admin/drivers/applications/${created.id}/decision`,
    { decision: 'approved' },
    { Authorization: `Bearer ${adminToken}` },
  );
  assert.equal(approved.status, 200);

  const events = await applications.listEvents(created.id);
  assert.equal(events.length, 2);
  assert.equal(events[0].newStatus, 'on_hold');
  assert.equal(events[1].previousStatus, 'on_hold');
  assert.equal(events[1].newStatus, 'approved');
});
