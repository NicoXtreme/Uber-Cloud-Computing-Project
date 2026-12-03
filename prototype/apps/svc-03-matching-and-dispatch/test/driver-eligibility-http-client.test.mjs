import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import test from 'node:test';
import { createHmac } from 'node:crypto';
import { createDriverEligibilityHttpClient } from '../dist/infrastructure/driver-eligibility-http-client.js';

const FetchResponse = globalThis.Response;

const SECRET = 'a'.repeat(32);

function decodePayload(token) {
  const [, payload] = token.split('.');
  return JSON.parse(Buffer.from(payload.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
}

function verifySignature(token, secret) {
  const [header, payload, signature] = token.split('.');
  const expected = createHmac('sha256', secret).update(`${header}.${payload}`).digest('base64')
    .replace(/=+$/u, '').replace(/\+/gu, '-').replace(/\//gu, '_');
  return expected === signature;
}

test('createDriverEligibilityHttpClient signs HS256 service JWT with role/typ/iss and calls svc-01 eligibility endpoint', async () => {
  let receivedUrl;
  let receivedAuth;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    receivedUrl = url.toString();
    receivedAuth = init.headers.Authorization;
    return new FetchResponse(JSON.stringify({ driverId: 'drv-1', eligible: true }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  try {
    const client = createDriverEligibilityHttpClient({
      baseUrl: 'http://127.0.0.1:3001', secret: SECRET, issuer: 'svc-01', subject: 'svc-03',
    });
    const eligible = await client('drv-1');
    assert.equal(eligible, true);
    assert.equal(receivedUrl, 'http://127.0.0.1:3001/v1/internal/drivers/drv-1/eligibility');
    assert.match(receivedAuth ?? '', /^Bearer /);
    const token = receivedAuth.slice('Bearer '.length);
    assert.equal(verifySignature(token, SECRET), true);
    const claims = decodePayload(token);
    assert.equal(claims.role, 'service');
    assert.equal(claims.typ, 'service');
    assert.equal(claims.iss, 'svc-01');
    assert.equal(claims.sub, 'svc-03');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('returns false when svc-01 responds non-200', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new FetchResponse('', { status: 404 });
  try {
    const client = createDriverEligibilityHttpClient({ secret: SECRET });
    assert.equal(await client('nope'), false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('returns false when svc-01 responds eligible=false', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new FetchResponse(JSON.stringify({ driverId: 'drv-2', eligible: false }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  try {
    const client = createDriverEligibilityHttpClient({ secret: SECRET });
    assert.equal(await client('drv-2'), false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('returns false on network failure', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error('boom'); };
  try {
    const client = createDriverEligibilityHttpClient({ secret: SECRET });
    assert.equal(await client('drv-3'), false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('rejects short secrets', () => {
  assert.throws(() => createDriverEligibilityHttpClient({ secret: 'short' }), /SVC_01_JWT_SECRET/);
});

test('rejects invalid base URL', () => {
  assert.throws(() => createDriverEligibilityHttpClient({ secret: SECRET, baseUrl: 'http://127.0.0.1:3001/v1' }), /SVC_01_URL/);
});

test('caches signed token across calls within TTL and refreshes when near expiry', async () => {
  const tokens = new Set();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (_url, init) => {
    tokens.add(init.headers.Authorization);
    return new FetchResponse(JSON.stringify({ driverId: 'drv', eligible: true }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  let fakeNow = Date.now();
  try {
    const client = createDriverEligibilityHttpClient({ secret: SECRET, tokenTtlSeconds: 60, now: () => new Date(fakeNow) });
    await client('a');
    await client('b');
    assert.equal(tokens.size, 1);
    fakeNow += 56_000;
    await client('c');
    assert.equal(tokens.size, 2);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
