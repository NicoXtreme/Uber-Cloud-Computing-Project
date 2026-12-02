import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { DeleteCommand, GetCommand } from '@aws-sdk/lib-dynamodb';
import { createApp } from '../dist/app.js';
import { caseRecordId } from '../dist/domain/case.js';
import { createRatingDocumentClient, ratingTable } from '../dist/infrastructure/dynamodb.js';
import { DynamoDbCaseRepository } from '../dist/infrastructure/dynamodb-case-repository.js';
import { DynamoDbTripRatingRepository } from '../dist/infrastructure/dynamodb-trip-rating-repository.js';
import {
  agentHeaders,
  assertContractResponse,
  completedTrip,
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

async function requestPatch(origin, path, { headers = {}, body } = {}) {
  return globalThis.fetch(`${origin}${path}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
    redirect: 'error',
  });
}

test('safety reports and support tickets persist privately in SVC-07 DynamoDB', { timeout: 15000 }, async (t) => {
  const tripId = `svc07-case-${randomUUID()}`;
  const client = createRatingDocumentClient();
  const cases = new DynamoDbCaseRepository(client);
  let incidentId;
  let ticketId;
  t.after(async () => {
    try {
      if (incidentId) {
        await client.send(new DeleteCommand({
          TableName: ratingTable,
          Key: { record_id: caseRecordId('incident', incidentId) },
        }));
      }
      if (ticketId) {
        await client.send(new DeleteCommand({
          TableName: ratingTable,
          Key: { record_id: caseRecordId('ticket', ticketId) },
        }));
      }
    } finally {
      client.destroy();
    }
  });

  const trip = completedTrip(tripId);
  const origin = await listen(t, createApp({
    ratings: new DynamoDbTripRatingRepository(client),
    cases,
    getTrip: async (id) => id === tripId ? trip : null,
    verifyBearerToken,
  }));
  const incidentDescription = 'Private safety report details';
  const incident = await assertContractResponse(
    await requestJson(origin, '/v1/incidents', {
      headers: riderHeaders,
      body: { tripId, category: 'safety', description: incidentDescription },
    }),
    201,
    reportIncident,
  );
  incidentId = incident.id;
  assert.equal(incident.status, 'open');
  assert.equal(JSON.stringify(incident).includes(incidentDescription), false);

  const storedIncident = await client.send(new GetCommand({
    TableName: ratingTable,
    Key: { record_id: caseRecordId('incident', incidentId) },
    ConsistentRead: true,
  }));
  assert.equal(storedIncident.Item.recordType, 'safety_incident');
  assert.equal(storedIncident.Item.reporterId, 'rider_001');
  assert.equal(storedIncident.Item.description, incidentDescription);

  await assertContractResponse(
    await requestGet(origin, `/v1/incidents/${incidentId}`, {
      headers: otherRiderHeaders,
    }),
    404,
    getIncident,
  );
  const resolvedIncident = await assertContractResponse(
    await requestPatch(origin, `/v1/agent/incidents/${incidentId}`, {
      headers: agentHeaders,
      body: { status: 'resolved' },
    }),
    200,
    updateIncident,
  );
  assert.equal(resolvedIncident.status, 'resolved');

  const ticketDescription = 'Private support ticket details';
  const ticket = await assertContractResponse(
    await requestJson(origin, '/v1/support-tickets', {
      headers: riderHeaders,
      body: { tripId, category: 'support', description: ticketDescription },
    }),
    201,
    openSupportTicket,
  );
  ticketId = ticket.id;
  const storedTicket = await client.send(new GetCommand({
    TableName: ratingTable,
    Key: { record_id: caseRecordId('ticket', ticketId) },
    ConsistentRead: true,
  }));
  assert.equal(storedTicket.Item.recordType, 'support_ticket');
  assert.equal(storedTicket.Item.reporterId, 'rider_001');
  assert.equal(storedTicket.Item.description, ticketDescription);

  const inProgressTicket = await assertContractResponse(
    await requestPatch(origin, `/v1/agent/support-tickets/${ticketId}`, {
      headers: agentHeaders,
      body: { status: 'in_progress' },
    }),
    200,
    updateSupportTicket,
  );
  assert.equal(inProgressTicket.status, 'in_progress');
  const visibleTicket = await assertContractResponse(
    await requestGet(origin, `/v1/support-tickets/${ticketId}`, { headers: riderHeaders }),
    200,
    getSupportTicket,
  );
  assert.equal(visibleTicket.status, 'in_progress');
  assert.equal(JSON.stringify(visibleTicket).includes(ticketDescription), false);
});
