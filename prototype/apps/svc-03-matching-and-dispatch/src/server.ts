import { createClient } from 'redis';
import { createApp } from './app.js';
import { createRideRequestedHandler } from './application/ride-requested-handler.js';
import { createLocalSqs, publishLocalEvent } from './infrastructure/local-events.js';
import { createDriverEligibilityHttpClient } from './infrastructure/driver-eligibility-http-client.js';
import { redisUrlFromEnv } from './infrastructure/redis.js';
import { RedisAvailabilityStore } from './infrastructure/redis-availability-store.js';
import { RedisOfferStore } from './infrastructure/redis-offer-store.js';
import { RedisRequestContextStore } from './infrastructure/redis-request-context-store.js';

const host = process.env.HOST ?? '127.0.0.1';
const port = Number(process.env.SVC_03_PORT ?? 3003);
const ttlSeconds = Number(process.env.SVC_03_AVAILABILITY_TTL_SECONDS ?? 60);
const offerTtlSeconds = Number(process.env.SVC_03_OFFER_TTL_SECONDS ?? 30);
const contextTtlSeconds = Number(process.env.SVC_03_CONTEXT_TTL_SECONDS ?? 900);

const client = createClient({ url: redisUrlFromEnv() });
client.on('error', () => undefined);

const availabilityStore = new RedisAvailabilityStore(client);
const offerStore = new RedisOfferStore(client);
const contextStore = new RedisRequestContextStore(client);

const sqs = process.env.SQS_ENDPOINT ? createLocalSqs(process.env.SQS_ENDPOINT) : undefined;
const publishEvent = sqs ? (event: unknown) => publishLocalEvent(sqs, event) : undefined;

const isDriverEligible = process.env.SVC_01_JWT_SECRET ? createDriverEligibilityHttpClient() : undefined;

const app = createApp({
  availabilityStore,
  offerStore,
  availabilityTtlSeconds: ttlSeconds,
  publishEvent,
  getRequestContext: (rideRequestId: string) => contextStore.get(rideRequestId),
  rematch: async (rideRequestId, rejectedDriverId) => {
    const context = await contextStore.get(rideRequestId);
    if (!context?.pickup) return;
    const candidates = await availabilityStore.findNearby(context.pickup, 5, 5);
    for (const { driverId } of candidates) {
      if (driverId === rejectedDriverId) continue;
      const id = `offer_${rideRequestId}_${driverId}`.slice(0, 128);
      const previous = await offerStore.get(id);
      if (previous?.status === 'pending' || previous?.status === 'accepted') return;
      if (previous || await offerStore.getCurrentForDriver(driverId)) continue;
      await offerStore.create({ id, rideRequestId, driverId, ttlSeconds: offerTtlSeconds });
      return;
    }
  },
  isDriverEligible,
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

let stopConsumer: () => Promise<void> = async () => undefined;
if (sqs) {
  void (async () => {
    try {
      // @ts-expect-error JS modules outside TS project
      const module = await import('../scripts/ride-requested-consumer.mjs');
      const handler = createRideRequestedHandler({
        availability: availabilityStore,
        offers: offerStore,
        publish: publishEvent,
        offerTtlSeconds,
      });
      stopConsumer = module.startRideRequestedConsumer({
        sqs,
        handler,
        redis: client,
        contextStore,
        contextTtlSeconds,
      });
    } catch (error) {
      console.error('SVC-03 failed to start RideRequested consumer', error);
    }
  })();
}

const shutdown = () => {
  process.off('SIGINT', shutdown);
  process.off('SIGTERM', shutdown);
  const timeout = setTimeout(() => server.closeAllConnections(), 5000).unref();
  server.close(async (error) => {
    clearTimeout(timeout);
    try { await stopConsumer(); } catch { /* ignore */ }
    try { await availabilityStore.close(); } catch { /* ignore */ }
    try { await offerStore.close(); } catch { /* ignore */ }
    if (error) {
      console.error('SVC-03 could not close the HTTP server cleanly');
      process.exitCode = 1;
    }
  });
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
