import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import process from 'node:process';
import test, { before, after } from 'node:test';
import { fileURLToPath, URL } from 'node:url';
import { promisify } from 'node:util';
import { PaymentRepositoryError } from '../dist/domain/errors.js';
import { createPaymentPool } from '../dist/infrastructure/postgres.js';
import { PostgresPaymentOrderRepository } from '../dist/infrastructure/postgres-payment-order-repository.js';

const run = promisify(execFile);
const migrateScript = fileURLToPath(new URL('../scripts/migrate.mjs', import.meta.url));

function repoError(code) {
  return (error) => error instanceof PaymentRepositoryError && error.code === code;
}

const pool = createPaymentPool();

before(async () => {
  await run(process.execPath, [migrateScript], { timeout: 15_000, env: process.env });
  await pool.query('TRUNCATE TABLE payment_events, payment_orders RESTART IDENTITY CASCADE');
});

after(async () => {
  await pool.end();
});

test('a valid payment order is inserted and read back', async () => {
  const repository = new PostgresPaymentOrderRepository(pool);
  const tripId = randomUUID();
  const order = await repository.insert({
    tripId,
    amount: { amountMinor: 1_870_000, currency: 'COP' },
  });
  assert.equal(order.tripId, tripId);
  assert.equal(order.amount.amountMinor, 1_870_000);
  assert.equal(order.amount.currency, 'COP');
  assert.equal(order.status, 'pending');
  assert.deepEqual(await repository.findById(order.id), order);
  assert.deepEqual(await repository.findByTripId(tripId), order);
});

test('a duplicate trip id is rejected as already_exists', async () => {
  const repository = new PostgresPaymentOrderRepository(pool);
  const tripId = randomUUID();
  await repository.insert({ tripId, amount: { amountMinor: 100, currency: 'USD' } });
  await assert.rejects(
    repository.insert({ tripId, amount: { amountMinor: 200, currency: 'USD' } }),
    repoError('already_exists'),
  );
});

test('check constraints at the database layer surface as validation_failed', async () => {
  const repository = new PostgresPaymentOrderRepository(pool);
  const tripId = randomUUID();
  await assert.rejects(
    pool.query(
      `INSERT INTO payment_orders (trip_id, amount_minor, currency, status) VALUES ($1, $2, $3, $4)`,
      [tripId, -1, 'USD', 'pending'],
    ),
    (error) => typeof error === 'object' && error !== null && error.code === '23514',
  );
  await assert.rejects(
    pool.query(
      `INSERT INTO payment_orders (trip_id, amount_minor, currency, status) VALUES ($1, $2, $3, $4)`,
      [tripId, 100, 'us', 'pending'],
    ),
    (error) => typeof error === 'object' && error !== null && error.code === '23514',
  );
  await assert.rejects(
    pool.query(
      `INSERT INTO payment_orders (trip_id, amount_minor, currency, status) VALUES ($1, $2, $3, $4)`,
      [tripId, 100, 'USD', 'unknown'],
    ),
    (error) => typeof error === 'object' && error !== null && error.code === '23514',
  );

  await assert.rejects(
    repository.insert({ tripId, amount: { amountMinor: 100, currency: 'USD' }, status: 'invalid' }),
    repoError('validation_failed'),
  );
});

test('migrations are idempotent when re-run', async () => {
  await run(process.execPath, [migrateScript], { timeout: 15_000, env: process.env });
  const { rows } = await pool.query('SELECT count(*)::int AS count FROM schema_migrations');
  assert.ok(rows[0].count >= 1);
});
