import assert from 'node:assert/strict';
import test from 'node:test';
import { createHmac } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { createSharedJwtVerifier } from '../dist/infrastructure/jwt-verifier.js';

const SECRET = 'a'.repeat(32);

function base64Url(input) {
  const buffer = typeof input === 'string' ? Buffer.from(input) : input;
  return buffer.toString('base64').replace(/=+$/u, '').replace(/\+/gu, '-').replace(/\//gu, '_');
}

function signHs256(secret, payload) {
  const header = base64Url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = base64Url(JSON.stringify(payload));
  const signature = base64Url(createHmac('sha256', secret).update(`${header}.${body}`).digest());
  return `${header}.${body}.${signature}`;
}

const nowSeconds = Math.floor(Date.now() / 1000);

test('accepts a valid access token and returns subject+role', async () => {
  const verifier = createSharedJwtVerifier({ secret: SECRET, issuer: 'svc-01' });
  const token = signHs256(SECRET, { sub: 'user-1', role: 'rider', typ: 'access', iss: 'svc-01', iat: nowSeconds, exp: nowSeconds + 60 });
  assert.deepEqual(await verifier(token), { subject: 'user-1', role: 'rider' });
});

test('rejects tokens signed with a different secret', async () => {
  const verifier = createSharedJwtVerifier({ secret: SECRET, issuer: 'svc-01' });
  const token = signHs256('b'.repeat(32), { sub: 'user-1', role: 'rider', typ: 'access', iss: 'svc-01', iat: nowSeconds, exp: nowSeconds + 60 });
  assert.equal(await verifier(token), null);
});

test('rejects tokens with the wrong issuer', async () => {
  const verifier = createSharedJwtVerifier({ secret: SECRET, issuer: 'svc-01' });
  const token = signHs256(SECRET, { sub: 'user-1', role: 'rider', typ: 'access', iss: 'other', iat: nowSeconds, exp: nowSeconds + 60 });
  assert.equal(await verifier(token), null);
});

test('rejects tokens with the wrong typ', async () => {
  const verifier = createSharedJwtVerifier({ secret: SECRET, issuer: 'svc-01' });
  const token = signHs256(SECRET, { sub: 'user-1', role: 'rider', typ: 'refresh', iss: 'svc-01', iat: nowSeconds, exp: nowSeconds + 60 });
  assert.equal(await verifier(token), null);
});

test('rejects expired tokens', async () => {
  const verifier = createSharedJwtVerifier({ secret: SECRET, issuer: 'svc-01' });
  const token = signHs256(SECRET, { sub: 'user-1', role: 'rider', typ: 'access', iss: 'svc-01', iat: nowSeconds - 120, exp: nowSeconds - 60 });
  assert.equal(await verifier(token), null);
});

test('rejects malformed tokens', async () => {
  const verifier = createSharedJwtVerifier({ secret: SECRET, issuer: 'svc-01' });
  assert.equal(await verifier('not.a.token'), null);
  assert.equal(await verifier('a.b'), null);
  assert.equal(await verifier(''), null);
});

test('refuses to be created with a short secret', () => {
  assert.throws(() => createSharedJwtVerifier({ secret: 'short' }), /at least 32/);
});
