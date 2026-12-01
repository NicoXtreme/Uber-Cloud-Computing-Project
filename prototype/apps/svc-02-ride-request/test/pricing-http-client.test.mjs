import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import test from 'node:test';
import express from 'express';
import { loadContract, validatePayload } from '../../../packages/contracts/scripts/openapi.mjs';
import { createApp } from '../dist/app.js';
import { createPricingHttpClient } from '../dist/infrastructure/pricing-http-client.js';
import { assertContractResponse, creation, listen, post, rideInput, verifyTestBearer } from '../test-support/http.mjs';

const estimatePath = '/v1/estimates';
const { paths } = await loadContract('svc-05');
const estimate = paths[estimatePath].get;
const trace = 'ride-pricing-test';
const sample = estimate.responses[200].content['application/json'].examples.sample.value;
const freshQuote = () => ({ ...sample, expiresAt: new Date(Date.now() + 60_000).toISOString() });
const hasCode = (code) => (error) => error.code === code;

async function mockPricing(t, handler, options = {}) {
  const app = express();
  app.get(estimatePath, handler);
  return createPricingHttpClient({ baseUrl: await listen(t, app), ...options });
}

test('Pricing GET follows OpenAPI and preserves trace and monetary minor units', async (t) => {
  const quote = { ...freshQuote(), fare: { currency: 'COP', amountMinor: Number.MAX_SAFE_INTEGER } };
  let received;
  const getQuote = await mockPricing(t, (request, response) => {
    received = { query: request.query, correlationId: request.get('X-Correlation-ID'), authorization: request.get('Authorization') };
    response.json(quote);
  }, { serviceToken: 'service-test-token' });
  const { quoteId, ...expected } = quote;
  assert.deepEqual(await getQuote(rideInput, trace), { id: quoteId, ...expected });
  assert.deepEqual({ ...received.query }, {
    pickupLat: String(rideInput.pickup.latitude), pickupLng: String(rideInput.pickup.longitude),
    destinationLat: String(rideInput.destination.latitude), destinationLng: String(rideInput.destination.longitude),
    serviceType: rideInput.serviceType,
  });
  assert.deepEqual(Object.keys(received.query).sort(), estimate.parameters.filter(({ in: where }) => where === 'query')
    .map(({ name }) => name).sort());
  for (const { in: where, name, schema } of estimate.parameters) {
    const value = where === 'header' ? received.correlationId : received.query[name];
    assert.ok(validatePayload(schema, schema.type === 'number' ? Number(value) : value).valid, name);
  }
  assert.ok(validatePayload(estimate.responses[200].content['application/json'].schema, quote).valid);
  assert.equal(received.correlationId, trace);
  assert.equal(received.authorization, 'Bearer service-test-token');
});

test('Pricing HTTP errors and authentication errors are classified without response details', async (t) => {
  for (const status of [302, 401, 403, 429, 500]) {
    let requests = 0;
    const getQuote = await mockPricing(t, (_request, response) => {
      requests++;
      response.status(status).set('Location', estimatePath).send('private provider details');
    });
    await assert.rejects(getQuote(rideInput, trace), (error) => {
      assert.ok(hasCode(status === 401 || status === 403 ? 'authentication_failed' : 'http_error')(error));
      return !error.message.includes('private provider details');
    });
    assert.equal(requests, 1);
  }
});

test('Pricing rejects malformed, incomplete, invalid and expired quotes', async (t) => {
  let payload;
  const getQuote = await mockPricing(t, (_request, response) => {
    response.type('json').send(payload);
  });
  const valid = freshQuote();
  const invalid = [
    '{', JSON.stringify({ ...valid, quoteId: undefined }),
    JSON.stringify({ ...valid, expiresAt: '2027-02-30T12:30:00Z' }),
    JSON.stringify({ ...valid, fare: { ...valid.fare, currency: 'cop' } }),
    JSON.stringify({ ...valid, fare: { ...valid.fare, amountMinor: 0.5 } }),
    JSON.stringify({ ...valid, fare: { ...valid.fare, amountMinor: Number.MAX_SAFE_INTEGER + 1 } }),
    JSON.stringify({ ...valid, etaSeconds: -1 }),
  ];
  for (const body of invalid) {
    payload = body;
    await assert.rejects(getQuote(rideInput, trace), hasCode('invalid_response'));
  }
  payload = JSON.stringify({ ...valid, expiresAt: new Date(Date.now() - 1000).toISOString() });
  await assert.rejects(getQuote(rideInput, trace), hasCode('expired_quote'));
});

test('Pricing timeout covers a stalled body and a refused connection fails safely', async (t) => {
  const getQuote = await mockPricing(t, (_request, response) => {
    response.type('json').write('{');
  }, { timeoutMs: 150 });
  await assert.rejects(getQuote(rideInput, trace), hasCode('timeout'));

  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  const unavailable = createPricingHttpClient({ baseUrl: `http://127.0.0.1:${port}` });
  await assert.rejects(unavailable(rideInput, trace), hasCode('network_failure'));
});

test('a failed Pricing call returns SVC-02 503 without creating a ride or forwarding the rider token', async (t) => {
  let authorization;
  const getQuote = await mockPricing(t, (request, response) => {
    authorization = request.get('Authorization');
    response.status(403).send('private pricing details');
  });
  let writes = 0;
  const origin = await listen(t, createApp({
    repository: { create() { writes++; } },
    verifyBearerToken: verifyTestBearer,
    getQuote,
  }));
  const response = await post(origin, rideInput, { 'X-Correlation-ID': trace });
  const result = await assertContractResponse(response, creation, 503);
  assert.equal(result.error.code, 'SERVICE_UNAVAILABLE');
  assert.equal(result.error.correlationId, trace);
  assert.equal(writes, 0);
  assert.equal(authorization, undefined);
});

test('Pricing settings accept Docker DNS origins and reject invalid configuration', () => {
  assert.equal(typeof createPricingHttpClient({ baseUrl: 'http://svc-05:3005' }), 'function');
  for (const baseUrl of ['not-a-url', 'ftp://svc-05', 'http://user:fake@svc-05', 'http://svc-05/path', 'http://svc-05/?']) {
    assert.throws(() => createPricingHttpClient({ baseUrl }), /must be an HTTP or HTTPS origin/);
  }
  assert.throws(() => createPricingHttpClient({ timeoutMs: 0 }), /must be an integer/);
  assert.throws(() => createPricingHttpClient({ serviceToken: 'bad token' }), hasCode('authentication_failed'));
});
