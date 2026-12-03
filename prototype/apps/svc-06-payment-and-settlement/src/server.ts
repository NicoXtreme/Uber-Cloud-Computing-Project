import { createApp } from './app.js';
import { createTripCompletedHandler } from './application/trip-completed-handler.js';
import { createPaymentPool } from './infrastructure/postgres.js';
import { PostgresChargeStore } from './infrastructure/postgres-charge-store.js';
import { PostgresPaymentOrderRepository } from './infrastructure/postgres-payment-order-repository.js';
import { PostgresPaymentEventRepository } from './infrastructure/postgres-payment-event-repository.js';
import { SimulatedPaymentProvider } from './infrastructure/simulated-payment-provider.js';
import { createSharedJwtVerifier } from './infrastructure/jwt-verifier.js';
import { createLocalSqs, publishLocalEvent } from './infrastructure/local-events.js';

const host = process.env.HOST ?? '127.0.0.1';
const port = Number(process.env.SVC_06_PORT ?? 3006);
const baseFareMinor = Number(process.env.SVC_06_BASE_FARE_MINOR ?? 5000);
const ratePerSecondMinor = Number(process.env.SVC_06_RATE_PER_SECOND_MINOR ?? 100);
const currency = process.env.SVC_06_CURRENCY ?? 'COP';

if (!Number.isInteger(baseFareMinor) || baseFareMinor < 0) {
  throw new Error('SVC_06_BASE_FARE_MINOR must be a non-negative integer.');
}
if (!Number.isInteger(ratePerSecondMinor) || ratePerSecondMinor < 0) {
  throw new Error('SVC_06_RATE_PER_SECOND_MINOR must be a non-negative integer.');
}
if (!/^[A-Z]{3}$/.test(currency)) {
  throw new Error('SVC_06_CURRENCY must be an ISO 4217 3-letter code.');
}

const pool = createPaymentPool();
const chargeStore = new PostgresChargeStore(pool);
const provider = new SimulatedPaymentProvider();

if (!process.env.SVC_01_JWT_SECRET && process.env.NODE_ENV === 'production') {
  throw new Error('SVC_01_JWT_SECRET is required in production for authenticated routes.');
}
const verifyBearerToken = process.env.SVC_01_JWT_SECRET ? createSharedJwtVerifier() : undefined;
if (!verifyBearerToken) {
  console.warn('SVC-06 starting without JWT verification; authenticated routes will accept unverified requests.');
}

const app = createApp({
  orders: new PostgresPaymentOrderRepository(pool),
  events: new PostgresPaymentEventRepository(pool),
  verifyBearerToken,
  checkReadiness: async () => {
    const { rows } = await pool.query<{ ready: boolean }>(
      `SELECT EXISTS (SELECT FROM pg_tables WHERE schemaname = current_schema() AND tablename = 'payment_orders') AS ready`,
    );
    return rows[0]?.ready === true;
  },
});

const server = app.listen(port, host, () => {
  console.info(`SVC-06 listening on ${host}:${port}`);
});

let stopConsumer: () => Promise<void> = async () => undefined;
if (process.env.SQS_ENDPOINT) {
  const sqs = createLocalSqs(process.env.SQS_ENDPOINT);
  void (async () => {
    try {
      // @ts-expect-error JS modules outside TS project
      const module = await import('../scripts/trip-completed-consumer.mjs');
      const handler = createTripCompletedHandler({
        provider,
        store: chargeStore,
        fare: { baseFareMinor, ratePerSecondMinor, currency },
      });
      stopConsumer = module.startTripCompletedConsumer({
        sqs, handler, publish: (event: unknown) => publishLocalEvent(sqs, event),
      });
    } catch (error) {
      console.error('SVC-06 failed to start TripCompleted consumer', error);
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
    void pool.end();
    if (error) {
      console.error('SVC-06 could not close the HTTP server cleanly');
      process.exitCode = 1;
    }
  });
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
