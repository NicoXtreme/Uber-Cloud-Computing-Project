import assert from 'node:assert/strict';
import test from 'node:test';
import { AccountRepositoryError } from '../dist/domain/errors.js';
import { normalizeNewUser } from '../dist/domain/user.js';
import { normalizeNewDriver } from '../dist/domain/driver.js';
import { normalizeNewVehicle } from '../dist/domain/vehicle.js';

function assertValidation(fn) {
  assert.throws(fn, (error) => error instanceof AccountRepositoryError && error.code === 'validation_failed');
}

test('normalizeNewUser lowercases email and preserves other fields', () => {
  const normalized = normalizeNewUser({
    email: '  Rider@Example.COM ',
    displayName: '  Sample Rider  ',
    passwordHash: 'hash',
    role: 'rider',
  });
  assert.equal(normalized.email, 'rider@example.com');
  assert.equal(normalized.displayName, 'Sample Rider');
  assert.equal(normalized.passwordHash, 'hash');
  assert.equal(normalized.role, 'rider');
});

test('normalizeNewUser rejects malformed inputs', () => {
  assertValidation(() => normalizeNewUser({ email: 'no-at', displayName: 'x', passwordHash: 'h', role: 'rider' }));
  assertValidation(() => normalizeNewUser({ email: 'a@b.co', displayName: '', passwordHash: 'h', role: 'rider' }));
  assertValidation(() => normalizeNewUser({ email: 'a@b.co', displayName: 'x', passwordHash: '', role: 'rider' }));
  assertValidation(() => normalizeNewUser({ email: 'a@b.co', displayName: 'x', passwordHash: 'h', role: 'owner' }));
});

test('normalizeNewDriver defaults status to pending and trims license', () => {
  const normalized = normalizeNewDriver({ userId: ' abc ', licenseNumber: ' LIC-1 ' });
  assert.equal(normalized.userId, 'abc');
  assert.equal(normalized.licenseNumber, 'LIC-1');
  assert.equal(normalized.status, 'pending');
});

test('normalizeNewDriver treats empty license as null and rejects bad status', () => {
  const normalized = normalizeNewDriver({ userId: 'abc', licenseNumber: '  ' });
  assert.equal(normalized.licenseNumber, null);
  assertValidation(() => normalizeNewDriver({ userId: '', status: 'pending' }));
  assertValidation(() => normalizeNewDriver({ userId: 'abc', status: 'unknown' }));
});

test('normalizeNewVehicle uppercases the plate and validates year', () => {
  const normalized = normalizeNewVehicle({
    driverId: 'driver-1', plate: ' abc-123 ', make: 'Toyota', model: 'Yaris', year: 2024,
  });
  assert.equal(normalized.plate, 'ABC-123');
  assertValidation(() => normalizeNewVehicle({ driverId: 'd', plate: 'p', make: 'm', model: 'm', year: 1800 }));
  assertValidation(() => normalizeNewVehicle({ driverId: 'd', plate: '', make: 'm', model: 'm', year: 2024 }));
  assertValidation(() => normalizeNewVehicle({ driverId: '', plate: 'p', make: 'm', model: 'm', year: 2024 }));
});
