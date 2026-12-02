import assert from 'node:assert/strict';
import test from 'node:test';
import { createApp } from '../dist/app.js';
import { createMemoryCaseRepository } from '../test-support/cases.mjs';
import {
  adminHeaders,
  agentHeaders,
  assertContractResponse,
  completedTrip,
  createMemoryTripRatingRepository,
  driverHeaders,
  getIncident,
  getSupportTicket,
  listen,
  openSupportTicket,
  otherRiderHeaders,
  reportIncident,
  requestGet,
  requestJson,
  riderHeaders,
  updateIncident,
  updateSupportTicket,
  verifyBearerToken,
} from '../test-support/ratings.mjs';

function createTestApp({ cases = createMemoryCaseRepository(), trip = completedTrip() } = {}) {
  return {
    app: createApp({
      ratings: createMemoryTripRatingRepository(),
      cases,
      getTrip: async (tripId) => trip?.tripId === tripId ? trip : null,
      verifyBearerToken,
    }),
    cases,
  };
}

function requestPatch(origin, path, { headers = {}, body } = {}) {
  return globalThis.fetch(`${origin}${path}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
    redirect: 'error',
  });
}

test('riders and drivers can create incidents while unrelated callers cannot', async (t) => {
  const { app, cases } = createTestApp();
  const origin = await listen(t, app);
  const input = {
    tripId: 'trip_001',
    category: 'safety',
    description: 'Private details about the incident',
  };

  await assertContractResponse(
    await requestJson(origin, '/v1/incidents', { headers: adminHeaders, body: input }),
    403,
    reportIncident,
  );
  const riderReport = await assertContractResponse(
    await requestJson(origin, '/v1/incidents', { headers: riderHeaders, body: input }),
    201,
    reportIncident,
  );
  assert.equal(riderReport.status, 'open');
  assert.equal('description' in riderReport, false);
  assert.equal(JSON.stringify(riderReport).includes(input.description), false);
  assert.equal(cases.incidents.get(riderReport.id).reporterId, 'rider_001');
  assert.equal(cases.incidents.get(riderReport.id).description, input.description);

  const driverReport = await assertContractResponse(
    await requestJson(origin, '/v1/incidents', { headers: driverHeaders, body: input }),
    201,
    reportIncident,
  );
  assert.equal(cases.incidents.get(driverReport.id).reporterId, 'driver_001');

  await assertContractResponse(
    await requestJson(origin, '/v1/incidents', { headers: otherRiderHeaders, body: input }),
    403,
    reportIncident,
  );
  assert.equal(cases.incidents.size, 2);
});

test('incident access is private to the reporter or an agent, with agent-owned status transitions', async (t) => {
  const { app } = createTestApp();
  const origin = await listen(t, app);
  const created = await assertContractResponse(
    await requestJson(origin, '/v1/incidents', {
      headers: riderHeaders,
      body: { tripId: 'trip_001', category: 'safety', description: 'Private report text' },
    }),
    201,
    reportIncident,
  );
  const path = `/v1/incidents/${created.id}`;

  const ownReport = await assertContractResponse(
    await requestGet(origin, path, { headers: riderHeaders }),
    200,
    getIncident,
  );
  assert.equal(ownReport.status, 'open');
  assert.equal('description' in ownReport, false);
  await assertContractResponse(await requestGet(origin, path, { headers: otherRiderHeaders }), 404, getIncident);
  await assertContractResponse(await requestGet(origin, path, { headers: adminHeaders }), 403, getIncident);
  await assertContractResponse(await requestGet(origin, path, { headers: agentHeaders }), 200, getIncident);

  await assertContractResponse(
    await requestPatch(origin, `/v1/agent/incidents/${created.id}`, {
      headers: riderHeaders,
      body: { status: 'assigned' },
    }),
    403,
    updateIncident,
  );
  const assigned = await assertContractResponse(
    await requestPatch(origin, `/v1/agent/incidents/${created.id}`, {
      headers: agentHeaders,
      body: { status: 'assigned' },
    }),
    200,
    updateIncident,
  );
  assert.equal(assigned.status, 'assigned');
  const resolved = await assertContractResponse(
    await requestPatch(origin, `/v1/agent/incidents/${created.id}`, {
      headers: agentHeaders,
      body: { status: 'resolved' },
    }),
    200,
    updateIncident,
  );
  assert.equal(resolved.status, 'resolved');
  await assertContractResponse(
    await requestPatch(origin, `/v1/agent/incidents/${created.id}`, {
      headers: agentHeaders,
      body: { status: 'escalated' },
    }),
    409,
    updateIncident,
  );
});

test('support tickets enforce owner access, validate private text, and transition by agent', async (t) => {
  const { app, cases } = createTestApp();
  const origin = await listen(t, app);
  const input = {
    tripId: 'trip_001',
    category: 'billing',
    description: 'Sensitive support context',
  };
  const ticket = await assertContractResponse(
    await requestJson(origin, '/v1/support-tickets', { headers: driverHeaders, body: input }),
    201,
    openSupportTicket,
  );
  assert.equal(ticket.status, 'open');
  assert.equal('description' in ticket, false);
  assert.equal(cases.tickets.get(ticket.id).reporterId, 'driver_001');
  assert.equal(cases.tickets.get(ticket.id).description, input.description);

  await assertContractResponse(
    await requestGet(origin, `/v1/support-tickets/${ticket.id}`, { headers: otherRiderHeaders }),
    404,
    getSupportTicket,
  );
  const ownTicket = await assertContractResponse(
    await requestGet(origin, `/v1/support-tickets/${ticket.id}`, { headers: driverHeaders }),
    200,
    getSupportTicket,
  );
  assert.equal(ownTicket.status, 'open');
  assert.equal('description' in ownTicket, false);
  await assertContractResponse(
    await requestGet(origin, `/v1/support-tickets/${ticket.id}`, { headers: agentHeaders }),
    200,
    getSupportTicket,
  );

  const unlinkedTicket = await assertContractResponse(
    await requestJson(origin, '/v1/support-tickets', {
      headers: riderHeaders,
      body: { category: 'account', description: 'No trip reference required' },
    }),
    201,
    openSupportTicket,
  );
  assert.equal('tripId' in unlinkedTicket, false);
  for (const body of [
    { tripId: 'trip_001', category: ' ', description: 'text' },
    { tripId: 'trip_001', category: 'billing', description: 'text\u0000private' },
    { category: 'billing', description: 'text', reporterId: 'rider_001' },
  ]) {
    const response = await requestJson(origin, '/v1/support-tickets', { headers: riderHeaders, body });
    const error = await assertContractResponse(response, 422, openSupportTicket);
    assert.equal(JSON.stringify(error).includes('private'), false);
  }
  assert.equal(cases.tickets.size, 2);

  await assertContractResponse(
    await requestPatch(origin, `/v1/agent/support-tickets/${ticket.id}`, {
      headers: adminHeaders,
      body: { status: 'in_progress' },
    }),
    403,
    updateSupportTicket,
  );
  const inProgress = await assertContractResponse(
    await requestPatch(origin, `/v1/agent/support-tickets/${ticket.id}`, {
      headers: agentHeaders,
      body: { status: 'in_progress' },
    }),
    200,
    updateSupportTicket,
  );
  assert.equal(inProgress.status, 'in_progress');
  const resolved = await assertContractResponse(
    await requestPatch(origin, `/v1/agent/support-tickets/${ticket.id}`, {
      headers: agentHeaders,
      body: { status: 'resolved' },
    }),
    200,
    updateSupportTicket,
  );
  assert.equal(resolved.status, 'resolved');
});

test('linked support cases and incident reports require a trip participant', async (t) => {
  const { app, cases } = createTestApp();
  const origin = await listen(t, app);
  await assertContractResponse(
    await requestJson(origin, '/v1/support-tickets', {
      headers: otherRiderHeaders,
      body: { tripId: 'trip_001', category: 'trip', description: 'Not a participant' },
    }),
    403,
    openSupportTicket,
  );
  await assertContractResponse(
    await requestJson(origin, '/v1/incidents', {
      headers: riderHeaders,
      body: { tripId: 'trip_missing', category: 'safety', description: 'Missing trip' },
    }),
    404,
    reportIncident,
  );
  assert.equal(cases.incidents.size, 0);
  assert.equal(cases.tickets.size, 0);
});

test('submitted case descriptions are not written to application logs', async (t) => {
  const { app } = createTestApp();
  const origin = await listen(t, app);
  const description = 'sensitive-case-description-should-not-be-logged';
  const logged = [];
  const methods = ['debug', 'info', 'log', 'warn', 'error'];
  const original = new Map(methods.map((method) => [method, globalThis.console[method]]));
  try {
    for (const method of methods) {
      globalThis.console[method] = (...args) => logged.push(args.map(String).join(' '));
    }
    await assertContractResponse(
      await requestJson(origin, '/v1/support-tickets', {
        headers: riderHeaders,
        body: { category: 'support', description },
      }),
      201,
      openSupportTicket,
    );
  } finally {
    for (const [method, log] of original) globalThis.console[method] = log;
  }
  assert.equal(logged.some((line) => line.includes(description)), false);
});
