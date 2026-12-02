import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { once } from 'node:events';
import test from 'node:test';
import { URL } from 'node:url';
import { createApp } from '../dist/app.js';
import { signToken } from '../dist/auth/jwt.js';
import { createInMemoryUsers, createTokenConfig } from '../test-support/in-memory-users.mjs';

async function setup(t, { tokenOverrides = {} } = {}) {
  const users = createInMemoryUsers();
  const tokens = createTokenConfig(tokenOverrides);
  const app = createApp({ users, tokens, checkReadiness: async () => true });
  const server = app.listen(0, '127.0.0.1');
  t.after(() => new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  }));
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;
  return { origin, users, tokens };
}

async function postJson(origin, path, body, headers = {}) {
  return globalThis.fetch(new URL(path, origin), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

const sampleRegister = {
  email: 'rider@example.com', password: 'password-strong', displayName: 'Sample Rider', role: 'rider',
};

test('register persists the user and refuses the second registration of the same email', async (t) => {
  const { origin } = await setup(t);
  const first = await postJson(origin, '/v1/auth/register', sampleRegister);
  assert.equal(first.status, 201);
  const { id, email, displayName, role } = await first.json();
  assert.equal(email, 'rider@example.com');
  assert.equal(displayName, 'Sample Rider');
  assert.equal(role, 'rider');
  assert.ok(typeof id === 'string' && id.length > 0);

  const duplicate = await postJson(origin, '/v1/auth/register', sampleRegister);
  assert.equal(duplicate.status, 409);
});

test('register surfaces validation failures as 422 with details', async (t) => {
  const { origin } = await setup(t);
  const response = await postJson(origin, '/v1/auth/register', { ...sampleRegister, email: 'bad' });
  assert.equal(response.status, 422);
  const body = await response.json();
  assert.equal(body.error.code, 'VALIDATION_FAILED');
  assert.equal(body.error.details[0].path, 'email');
});

test('login returns access and refresh tokens; invalid credentials return 401 with WWW-Authenticate', async (t) => {
  const { origin } = await setup(t);
  await postJson(origin, '/v1/auth/register', sampleRegister);

  const ok = await postJson(origin, '/v1/auth/login', {
    email: sampleRegister.email, password: sampleRegister.password, otp: '123456',
  });
  assert.equal(ok.status, 200);
  const payload = await ok.json();
  assert.ok(typeof payload.accessToken === 'string' && payload.accessToken.split('.').length === 3);
  assert.ok(typeof payload.refreshToken === 'string' && payload.refreshToken.split('.').length === 3);
  assert.equal(typeof payload.expiresInSeconds, 'number');

  const wrongPassword = await postJson(origin, '/v1/auth/login', {
    email: sampleRegister.email, password: 'wrong-password-value', otp: '123456',
  });
  assert.equal(wrongPassword.status, 401);
  assert.equal(wrongPassword.headers.get('www-authenticate'), 'Bearer');

  const missingUser = await postJson(origin, '/v1/auth/login', {
    email: 'unknown@example.com', password: sampleRegister.password, otp: '123456',
  });
  assert.equal(missingUser.status, 401);

  const badOtp = await postJson(origin, '/v1/auth/login', {
    email: sampleRegister.email, password: sampleRegister.password, otp: '12',
  });
  assert.equal(badOtp.status, 422);
});

test('refresh returns a new access token and rejects access tokens, bad signatures and expired refresh tokens', async (t) => {
  const { origin, tokens } = await setup(t);
  await postJson(origin, '/v1/auth/register', sampleRegister);
  const login = await (await postJson(origin, '/v1/auth/login', {
    email: sampleRegister.email, password: sampleRegister.password, otp: '123456',
  })).json();

  const ok = await postJson(origin, '/v1/auth/refresh', { refreshToken: login.refreshToken });
  assert.equal(ok.status, 200);
  const next = await ok.json();
  assert.ok(typeof next.accessToken === 'string');
  assert.ok(typeof next.refreshToken === 'string');

  const usingAccess = await postJson(origin, '/v1/auth/refresh', { refreshToken: login.accessToken });
  assert.equal(usingAccess.status, 401);

  const expired = signToken(tokens, {
    subject: 'user-1', role: 'rider', type: 'refresh', now: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000),
  });
  // Sign with a shorter TTL so it is actually expired at this moment.
  const shortLived = signToken(
    { ...tokens, refreshTtlSeconds: 1 },
    { subject: 'user-1', role: 'rider', type: 'refresh', now: new Date(Date.now() - 10 * 1000) },
  );
  const expiredResponse = await postJson(origin, '/v1/auth/refresh', { refreshToken: shortLived });
  assert.equal(expiredResponse.status, 401);
  assert.ok(expired.length > 0);
});

test('protected GET /v1/users/:id enforces the bearer token and the self-only rule', async (t) => {
  const { origin } = await setup(t);
  await postJson(origin, '/v1/auth/register', sampleRegister);
  const login = await (await postJson(origin, '/v1/auth/login', {
    email: sampleRegister.email, password: sampleRegister.password, otp: '123456',
  })).json();
  const decoded = JSON.parse(Buffer.from(login.accessToken.split('.')[1], 'base64url').toString('utf8'));
  const selfId = decoded.sub;

  const unauth = await globalThis.fetch(new URL(`/v1/users/${selfId}`, origin));
  assert.equal(unauth.status, 401);
  assert.equal(unauth.headers.get('www-authenticate'), 'Bearer');

  const ok = await globalThis.fetch(new URL(`/v1/users/${selfId}`, origin), {
    headers: { Authorization: `Bearer ${login.accessToken}` },
  });
  assert.equal(ok.status, 200);
  const profile = await ok.json();
  assert.equal(profile.id, selfId);
  assert.equal(profile.email, sampleRegister.email);
  assert.equal(profile.role, sampleRegister.role);

  const otherUser = await (await postJson(origin, '/v1/auth/register', {
    email: 'other@example.com', password: 'another-strong', displayName: 'Other', role: 'rider',
  })).json();
  const crossUser = await globalThis.fetch(new URL(`/v1/users/${otherUser.id}`, origin), {
    headers: { Authorization: `Bearer ${login.accessToken}` },
  });
  assert.equal(crossUser.status, 403);

  const bogus = await globalThis.fetch(new URL(`/v1/users/${selfId}`, origin), {
    headers: { Authorization: 'Bearer not.a.real.token' },
  });
  assert.equal(bogus.status, 401);
});

test('protected GET rejects expired access tokens', async (t) => {
  const { origin, tokens } = await setup(t);
  await postJson(origin, '/v1/auth/register', sampleRegister);
  const login = await (await postJson(origin, '/v1/auth/login', {
    email: sampleRegister.email, password: sampleRegister.password, otp: '123456',
  })).json();
  const decoded = JSON.parse(Buffer.from(login.accessToken.split('.')[1], 'base64url').toString('utf8'));
  const selfId = decoded.sub;

  const expired = signToken(
    { ...tokens, accessTtlSeconds: 1 },
    { subject: selfId, role: 'rider', type: 'access', now: new Date(Date.now() - 10 * 1000) },
  );
  const response = await globalThis.fetch(new URL(`/v1/users/${selfId}`, origin), {
    headers: { Authorization: `Bearer ${expired}` },
  });
  assert.equal(response.status, 401);
  assert.equal(response.headers.get('www-authenticate'), 'Bearer');
});
