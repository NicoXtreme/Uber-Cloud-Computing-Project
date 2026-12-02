import { createClient } from 'redis';

export function redisUrlFromEnv(env: NodeJS.ProcessEnv = process.env): string {
  const host = env.SVC_03_REDIS_HOST ?? '127.0.0.1';
  const port = Number(env.SVC_03_REDIS_PORT ?? 6379);
  const password = env.SVC_03_REDIS_PASSWORD ?? env.LOCAL_REDIS_PASSWORD ?? 'local-redis-only';
  if (!Number.isInteger(port) || port <= 0 || port > 65535) throw new Error('SVC_03_REDIS_PORT must be valid.');
  const auth = password ? `:${encodeURIComponent(password)}@` : '';
  return `redis://${auth}${host}:${port}`;
}

export async function createRedisClient(env: NodeJS.ProcessEnv = process.env) {
  const client = createClient({ url: redisUrlFromEnv(env) });
  client.on('error', () => undefined);
  await client.connect();
  return client;
}