import { createClient } from 'redis';
import { createApp } from './app.js';
import { redisUrlFromEnv } from './infrastructure/redis.js';
import { RedisAvailabilityStore } from './infrastructure/redis-availability-store.js';

const host = process.env.HOST ?? '127.0.0.1';
const port = Number(process.env.SVC_03_PORT ?? 3003);
const ttlSeconds = Number(process.env.SVC_03_AVAILABILITY_TTL_SECONDS ?? 60);

const client = createClient({ url: redisUrlFromEnv() });
client.on('error', () => undefined);

const store = new RedisAvailabilityStore(client);
const app = createApp({
  availabilityStore: store,
  availabilityTtlSeconds: ttlSeconds,
  checkReadiness: async () => {
    if (!client.isOpen) return false;
    try {
      return (await client.ping()) === 'PONG';
    } catch {
      return false;
    }
  },
});

const server = app.listen(port, host, () => {
  console.info(`SVC-03 listening on ${host}:${port}`);
});

void client.connect().catch(() => undefined);

const shutdown = () => {
  process.off('SIGINT', shutdown);
  process.off('SIGTERM', shutdown);
  const timeout = setTimeout(() => server.closeAllConnections(), 5000).unref();
  server.close((error) => {
    clearTimeout(timeout);
    void store.close();
    if (error) {
      console.error('SVC-03 could not close the HTTP server cleanly');
      process.exitCode = 1;
    }
  });
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
