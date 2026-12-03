import { Pool, type PoolConfig } from 'pg';

export function postgresConfig(env: NodeJS.ProcessEnv = process.env): PoolConfig {
  const host = env.SVC_06_PG_HOST ?? '127.0.0.1';
  const port = Number(env.SVC_06_PG_PORT ?? 5432);
  const user = env.SVC_06_PG_USER ?? 'svc_06';
  const database = env.SVC_06_PG_DATABASE ?? 'svc_06';
  const password = env.SVC_06_PG_PASSWORD ?? env.LOCAL_SVC_06_PASSWORD ?? 'local-svc06-only';
  if (!Number.isInteger(port) || port <= 0 || port > 65_535) {
    throw new Error('SVC_06_PG_PORT must be a positive integer below 65536.');
  }
  return {
    host,
    port,
    user,
    database,
    password,
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 3_000,
    statement_timeout: 10_000,
    ssl: env.PGSSLMODE || env.DB_SSL ? { rejectUnauthorized: false } : undefined,
  };
}

export function createPaymentPool(env: NodeJS.ProcessEnv = process.env): Pool {
  return new Pool(postgresConfig(env));
}
