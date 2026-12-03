import { readdir, readFile } from 'node:fs/promises';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import pg from 'pg';

const migrationsDir = fileURLToPath(new URL('../migrations/', import.meta.url));

function connectionConfig() {
  const host = process.env.SVC_01_PG_HOST ?? '127.0.0.1';
  const port = Number(process.env.SVC_01_PG_PORT ?? 5432);
  const user = process.env.SVC_01_PG_USER ?? 'svc_01';
  const database = process.env.SVC_01_PG_DATABASE ?? 'svc_01';
  const password = process.env.SVC_01_PG_PASSWORD ?? process.env.LOCAL_SVC_01_PASSWORD ?? 'local-svc01-only';
  const ssl = process.env.PGSSLMODE || process.env.DB_SSL ? { rejectUnauthorized: false } : undefined;
  return { host, port, user, database, password, connectionTimeoutMillis: 3000, statement_timeout: 30_000, ssl };
}

async function listMigrations() {
  const entries = await readdir(migrationsDir);
  return entries.filter((name) => name.endsWith('.sql')).sort();
}

async function main() {
  const client = new pg.Client(connectionConfig());
  await client.connect();
  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        name        text        PRIMARY KEY,
        applied_at  timestamptz NOT NULL DEFAULT now()
      )
    `);
    const applied = new Set((await client.query('SELECT name FROM schema_migrations')).rows.map((row) => row.name));
    for (const name of await listMigrations()) {
      if (applied.has(name)) {
        process.stdout.write(`skip ${name}\n`);
        continue;
      }
      const sql = await readFile(new URL(name, new URL('../migrations/', import.meta.url)), 'utf8');
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [name]);
        await client.query('COMMIT');
        process.stdout.write(`apply ${name}\n`);
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      }
    }
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  process.stderr.write(`${error.message}\n`);
  process.exit(1);
});
