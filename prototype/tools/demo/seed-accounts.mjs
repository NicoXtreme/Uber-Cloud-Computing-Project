// Seeds an approved driver + vehicle directly into svc-01's PostgreSQL.
// Avoids the admin-approval dance and keeps the end-to-end demo deterministic.
// Idempotent: ON CONFLICT no-ops on repeated runs.

import console from 'node:console';
import { randomBytes, scrypt as scryptCallback } from 'node:crypto';
import { promisify } from 'node:util';
import pg from 'pg';

const scrypt = promisify(scryptCallback);
const SALT_BYTES = 16;
const KEY_BYTES = 64;
const ENCODED_PREFIX = 'scrypt$1$';

async function hashPassword(password) {
  const salt = randomBytes(SALT_BYTES);
  const derived = await scrypt(password, salt, KEY_BYTES);
  return `${ENCODED_PREFIX}${salt.toString('base64url')}$${derived.toString('base64url')}`;
}

function poolFromEnv(env = process.env) {
  return new pg.Pool({
    host: env.SVC_01_PG_HOST ?? '127.0.0.1',
    port: Number(env.SVC_01_PG_PORT ?? 5432),
    user: env.SVC_01_PG_USER ?? 'svc_01',
    database: env.SVC_01_PG_DATABASE ?? 'svc_01',
    password: env.SVC_01_PG_PASSWORD ?? env.LOCAL_SVC_01_PASSWORD ?? 'local-svc01-only',
    ssl: env.PGSSLMODE || env.DB_SSL ? { rejectUnauthorized: false } : undefined,
  });
}

export async function seedApprovedDriver({ email, displayName, password, plate, make, model, year }, env = process.env) {
  const pool = poolFromEnv(env);
  try {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const passwordHash = await hashPassword(password);
      const user = await client.query(
        `INSERT INTO users (email, display_name, password_hash, role)
           VALUES ($1, $2, $3, 'driver')
           ON CONFLICT (email) DO UPDATE SET updated_at = now()
           RETURNING id`,
        [email, displayName, passwordHash],
      );
      const userId = user.rows[0].id;
      // Force drivers.id = users.id so JWT `sub` (userId) matches both
      // svc-01 eligibility lookup (by drivers.id) and svc-04 trip ownership (by driverId).
      const driver = await client.query(
        `INSERT INTO drivers (id, user_id, status)
           VALUES ($1, $1, 'approved')
           ON CONFLICT (user_id) DO UPDATE SET status = 'approved', updated_at = now()
           RETURNING id`,
        [userId],
      );
      const driverId = driver.rows[0].id;
      await client.query(
        `INSERT INTO vehicles (driver_id, plate, make, model, year)
           VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (plate) DO UPDATE SET driver_id = $1, make = $3, model = $4, year = $5, updated_at = now()`,
        [driverId, plate, make, model, year],
      );
      await client.query('COMMIT');
      return { userId, driverId };
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  } finally {
    await pool.end();
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { randomUUID } = await import('node:crypto');
  seedApprovedDriver({
    email: process.env.DEMO_DRIVER_EMAIL ?? 'driver-demo@example.com',
    displayName: 'Demo Driver',
    password: process.env.DEMO_DRIVER_PASSWORD ?? 'demo-driver-pass-1234',
    plate: process.env.DEMO_DRIVER_PLATE ?? `DEMO-${randomUUID().slice(0, 4).toUpperCase()}`,
    make: 'Toyota', model: 'Corolla', year: 2023,
  })
    .then((result) => { console.info('seeded', result); })
    .catch((error) => { console.error(error); process.exitCode = 1; });
}
