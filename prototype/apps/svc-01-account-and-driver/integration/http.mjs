import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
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
  await pool.query('TRUNCATE TABLE vehicles, drivers, users RESTART IDENTITY CASCADE');
  const app = createApp({
    users: new PostgresUserRepository(pool),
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

async function postJson(origin, path, body, headers = {}) {
  return globalThis.fetch(new URL(path, origin), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

function sampleRegistration(suffix = randomUUID().slice(0, 8)) {
  return {
    email: `rider-${suffix}@example.com`,
    password: 'password-strong',
    displayName: `Rider ${suffix}`,
    role: 'rider',
  };
}

test('register, login, refresh, and access the protected profile end to end', async (t) => {
  const origin = await withServer(t);
  const registration = sampleRegistration();
  const register = await postJson(origin, '/v1/auth/register', registration);
  assert.equal(register.status, 201);
  const created = await register.json();
  assert.equal(created.email, registration.email);

  const login = await postJson(origin, '/v1/auth/login', {
    email: registration.email, password: registration.password, otp: '000000',
  });
  assert.equal(login.status, 200);
  const session = await login.json();
  assert.ok(session.accessToken && session.refreshToken);

  const profile = await globalThis.fetch(new URL(`/v1/users/${created.id}`, origin), {
    headers: { Authorization: `Bearer ${session.accessToken}` },
  });
  assert.equal(profile.status, 200);
  const body = await profile.json();
  assert.equal(body.email, registration.email);
  assert.equal(body.role, 'rider');

  const refreshed = await postJson(origin, '/v1/auth/refresh', { refreshToken: session.refreshToken });
  assert.equal(refreshed.status, 200);
  const refreshedBody = await refreshed.json();
  assert.ok(refreshedBody.accessToken);
  assert.ok(refreshedBody.refreshToken);
  const check = await globalThis.fetch(new URL(`/v1/users/${created.id}`, origin), {
    headers: { Authorization: `Bearer ${refreshedBody.accessToken}` },
  });
  assert.equal(check.status, 200);
});

test('invalid credentials, invalid and expired tokens all return 401 with WWW-Authenticate', async (t) => {
  const origin = await withServer(t);
  const registration = sampleRegistration();
  await postJson(origin, '/v1/auth/register', registration);

  const wrongPassword = await postJson(origin, '/v1/auth/login', {
    email: registration.email, password: 'another-value', otp: '000000',
  });
  assert.equal(wrongPassword.status, 401);
  assert.equal(wrongPassword.headers.get('www-authenticate'), 'Bearer');

  const session = await (await postJson(origin, '/v1/auth/login', {
    email: registration.email, password: registration.password, otp: '000000',
  })).json();
  const selfId = JSON.parse(Buffer.from(session.accessToken.split('.')[1], 'base64url').toString('utf8')).sub;

  const noHeader = await globalThis.fetch(new URL(`/v1/users/${selfId}`, origin));
  assert.equal(noHeader.status, 401);
  assert.equal(noHeader.headers.get('www-authenticate'), 'Bearer');

  const bogus = await globalThis.fetch(new URL(`/v1/users/${selfId}`, origin), {
    headers: { Authorization: 'Bearer not.a.jwt.at.all' },
  });
  assert.equal(bogus.status, 401);

  const expired = signToken(
    { ...tokens, accessTtlSeconds: 1 },
    { subject: selfId, role: 'rider', type: 'access', now: new Date(Date.now() - 10 * 1000) },
  );
  const expiredResponse = await globalThis.fetch(new URL(`/v1/users/${selfId}`, origin), {
    headers: { Authorization: `Bearer ${expired}` },
  });
  assert.equal(expiredResponse.status, 401);
});
