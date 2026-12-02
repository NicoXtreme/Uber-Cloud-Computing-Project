import assert from 'node:assert/strict';
import test from 'node:test';
import { loadTokenConfig, signToken, TokenError, verifyToken } from '../dist/auth/jwt.js';
import { createTokenConfig } from '../test-support/in-memory-users.mjs';

function tokenError(code) {
  return (error) => error instanceof TokenError && error.code === code;
}

test('signToken and verifyToken round-trip access and refresh tokens', () => {
  const config = createTokenConfig();
  const access = signToken(config, { subject: 'user-1', role: 'rider', type: 'access' });
  const refresh = signToken(config, { subject: 'user-1', role: 'driver', type: 'refresh' });
  const accessClaims = verifyToken(config, access, 'access');
  const refreshClaims = verifyToken(config, refresh, 'refresh');
  assert.equal(accessClaims.sub, 'user-1');
  assert.equal(accessClaims.role, 'rider');
  assert.equal(accessClaims.typ, 'access');
  assert.equal(accessClaims.exp - accessClaims.iat, config.accessTtlSeconds);
  assert.equal(refreshClaims.typ, 'refresh');
  assert.equal(refreshClaims.role, 'driver');
});

test('verifyToken rejects tokens with the wrong type, bad signature and malformed payload', () => {
  const config = createTokenConfig();
  const other = createTokenConfig({ secret: 'different-secret-'.padEnd(32, 'y') });
  const access = signToken(config, { subject: 'user-1', role: 'rider', type: 'access' });
  assert.throws(() => verifyToken(config, access, 'refresh'), tokenError('wrong_type'));
  assert.throws(() => verifyToken(other, access, 'access'), tokenError('invalid_signature'));
  assert.throws(() => verifyToken(config, 'not-a-jwt', 'access'), tokenError('invalid_signature'));
});

test('verifyToken rejects expired tokens', () => {
  const config = createTokenConfig({ accessTtlSeconds: 1 });
  const past = new Date(Date.now() - 2 * 60 * 1000);
  const access = signToken(config, { subject: 'user-1', role: 'rider', type: 'access', now: past });
  assert.throws(() => verifyToken(config, access, 'access'), tokenError('expired'));
});

test('loadTokenConfig validates the required environment variables', () => {
  assert.throws(() => loadTokenConfig({}), /SVC_01_JWT_SECRET/);
  assert.throws(() => loadTokenConfig({ SVC_01_JWT_SECRET: 'short' }), /SVC_01_JWT_SECRET/);
  const config = loadTokenConfig({ SVC_01_JWT_SECRET: 'x'.repeat(32) });
  assert.equal(config.accessTtlSeconds, 900);
  assert.equal(config.refreshTtlSeconds, 2_592_000);
  assert.equal(config.issuer, 'svc-01');
  assert.throws(
    () => loadTokenConfig({ SVC_01_JWT_SECRET: 'x'.repeat(32), SVC_01_JWT_ACCESS_TTL_SECONDS: '0' }),
    /SVC_01_JWT_ACCESS_TTL_SECONDS/,
  );
  assert.throws(
    () => loadTokenConfig({ SVC_01_JWT_SECRET: 'x'.repeat(32), SVC_01_JWT_REFRESH_TTL_SECONDS: 'nope' }),
    /SVC_01_JWT_REFRESH_TTL_SECONDS/,
  );
});
