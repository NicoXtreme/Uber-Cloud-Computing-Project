import assert from 'node:assert/strict';
import test from 'node:test';
import { hashPassword, verifyPassword } from '../dist/auth/password.js';

test('hashPassword produces a different hash each time for the same password', async () => {
  const first = await hashPassword('correcthorsebatterystaple');
  const second = await hashPassword('correcthorsebatterystaple');
  assert.notEqual(first, second);
  assert.match(first, /^scrypt\$1\$[A-Za-z0-9_-]+\$[A-Za-z0-9_-]+$/);
});

test('verifyPassword accepts the matching password and rejects anything else', async () => {
  const hash = await hashPassword('correcthorsebatterystaple');
  assert.equal(await verifyPassword('correcthorsebatterystaple', hash), true);
  assert.equal(await verifyPassword('CorrectHorseBatteryStaple', hash), false);
  assert.equal(await verifyPassword('', hash), false);
});

test('verifyPassword rejects malformed encodings without throwing', async () => {
  assert.equal(await verifyPassword('pw', 'not-a-hash'), false);
  assert.equal(await verifyPassword('pw', 'scrypt$1$only-one-part'), false);
  assert.equal(await verifyPassword('pw', 'scrypt$1$short$short'), false);
});

test('hashPassword enforces the documented length window', async () => {
  await assert.rejects(hashPassword('short'), /8 and 128/);
  await assert.rejects(hashPassword('a'.repeat(129)), /8 and 128/);
});
