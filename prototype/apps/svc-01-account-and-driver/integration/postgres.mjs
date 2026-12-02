import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import process from 'node:process';
import test, { before, after } from 'node:test';
import { fileURLToPath, URL } from 'node:url';
import { promisify } from 'node:util';
import { AccountRepositoryError } from '../dist/domain/errors.js';
import { createAccountPool } from '../dist/infrastructure/postgres.js';
import { PostgresUserRepository } from '../dist/infrastructure/postgres-user-repository.js';
import { PostgresDriverRepository } from '../dist/infrastructure/postgres-driver-repository.js';
import { PostgresVehicleRepository } from '../dist/infrastructure/postgres-vehicle-repository.js';

const run = promisify(execFile);
const migrateScript = fileURLToPath(new URL('../scripts/migrate.mjs', import.meta.url));

function repoError(code) {
  return (error) => error instanceof AccountRepositoryError && error.code === code;
}

function uniqueSuffix() {
  return randomUUID().slice(0, 8);
}

const pool = createAccountPool();

before(async () => {
  await run(process.execPath, [migrateScript], { timeout: 15_000, env: process.env });
  await pool.query('TRUNCATE TABLE vehicles, drivers, users RESTART IDENTITY CASCADE');
});

after(async () => {
  await pool.end();
});

test('repositories insert and read back the three entities', async () => {
  const users = new PostgresUserRepository(pool);
  const drivers = new PostgresDriverRepository(pool);
  const vehicles = new PostgresVehicleRepository(pool);
  const suffix = uniqueSuffix();

  const user = await users.insert({
    email: `rider-${suffix}@example.com`,
    displayName: 'Sample Rider',
    passwordHash: 'hash',
    role: 'driver',
  });
  assert.equal(user.email, `rider-${suffix}@example.com`);
  assert.deepEqual(await users.findById(user.id), user);
  assert.deepEqual(await users.findByEmail(user.email), user);

  const driver = await drivers.insert({ userId: user.id, licenseNumber: `LIC-${suffix}` });
  assert.equal(driver.userId, user.id);
  assert.equal(driver.status, 'pending');
  assert.deepEqual(await drivers.findById(driver.id), driver);
  assert.deepEqual(await drivers.findByUserId(user.id), driver);

  const vehicle = await vehicles.insert({
    driverId: driver.id, plate: `plate-${suffix}`, make: 'Toyota', model: 'Yaris', year: 2024,
  });
  assert.equal(vehicle.plate, `PLATE-${suffix}`.toUpperCase());
  assert.deepEqual(await vehicles.findById(vehicle.id), vehicle);
  assert.deepEqual(await vehicles.findByDriverId(driver.id), [vehicle]);
});

test('duplicate email, user and plate are rejected as already_exists', async () => {
  const users = new PostgresUserRepository(pool);
  const drivers = new PostgresDriverRepository(pool);
  const vehicles = new PostgresVehicleRepository(pool);
  const suffix = uniqueSuffix();

  const user = await users.insert({
    email: `dup-${suffix}@example.com`,
    displayName: 'Dup',
    passwordHash: 'hash',
    role: 'driver',
  });
  await assert.rejects(
    users.insert({ email: user.email, displayName: 'Other', passwordHash: 'hash', role: 'rider' }),
    repoError('already_exists'),
  );

  const driver = await drivers.insert({ userId: user.id });
  await assert.rejects(drivers.insert({ userId: user.id }), repoError('already_exists'));

  await vehicles.insert({ driverId: driver.id, plate: `dup-${suffix}`, make: 'Toyota', model: 'Yaris', year: 2024 });
  const otherDriver = await drivers.insert({
    userId: (await users.insert({
      email: `other-${suffix}@example.com`, displayName: 'Other', passwordHash: 'hash', role: 'driver',
    })).id,
  });
  await assert.rejects(
    vehicles.insert({ driverId: otherDriver.id, plate: `dup-${suffix}`, make: 'Toyota', model: 'Corolla', year: 2024 }),
    repoError('already_exists'),
  );
});

test('invalid relations are rejected as invalid_relation', async () => {
  const drivers = new PostgresDriverRepository(pool);
  const vehicles = new PostgresVehicleRepository(pool);
  const absentUser = randomUUID();
  const absentDriver = randomUUID();

  await assert.rejects(drivers.insert({ userId: absentUser }), repoError('invalid_relation'));
  await assert.rejects(
    vehicles.insert({ driverId: absentDriver, plate: `absent-${uniqueSuffix()}`, make: 'Toyota', model: 'Yaris', year: 2024 }),
    repoError('invalid_relation'),
  );
});

test('check and validation constraints surface as validation_failed', async () => {
  const users = new PostgresUserRepository(pool);
  const vehicles = new PostgresVehicleRepository(pool);
  const suffix = uniqueSuffix();

  await assert.rejects(
    users.insert({ email: `bad-${suffix}@example.com`, displayName: 'X', passwordHash: 'h', role: 'invalid' }),
    repoError('validation_failed'),
  );

  const user = await users.insert({
    email: `vd-${suffix}@example.com`, displayName: 'X', passwordHash: 'h', role: 'driver',
  });
  const drivers = new PostgresDriverRepository(pool);
  const driver = await drivers.insert({ userId: user.id });
  await assert.rejects(
    vehicles.insert({ driverId: driver.id, plate: `yr-${suffix}`, make: 'Toyota', model: 'Yaris', year: 1800 }),
    repoError('validation_failed'),
  );
});

test('migrations are idempotent when re-run', async () => {
  await run(process.execPath, [migrateScript], { timeout: 15_000, env: process.env });
  const { rows } = await pool.query('SELECT count(*)::int AS count FROM schema_migrations');
  assert.ok(rows[0].count >= 1);
});
