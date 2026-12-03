import { createApp } from './app.js';
import { createTripCompletedHandler } from './application/trip-completed-handler.js';
import { createRatingDocumentClient } from './infrastructure/dynamodb.js';
import { DynamoDbCaseRepository } from './infrastructure/dynamodb-case-repository.js';
import { DynamoDbTripRatingRepository } from './infrastructure/dynamodb-trip-rating-repository.js';
import { createSharedJwtVerifier } from './infrastructure/jwt-verifier.js';
import { createTripLookup } from './infrastructure/trip-http-client.js';
import { InMemoryCompletedTripStore } from './domain/completed-trip-store.js';

const host = process.env.HOST ?? '127.0.0.1';
const port = Number(process.env.SVC_07_PORT ?? 3007);

const documentClient = createRatingDocumentClient();
const completedStore = new InMemoryCompletedTripStore();
if (!process.env.SVC_01_JWT_SECRET && process.env.NODE_ENV === 'production') {
  throw new Error('SVC_01_JWT_SECRET is required in production for authenticated routes.');
}
const verifyBearerToken = process.env.SVC_01_JWT_SECRET ? createSharedJwtVerifier() : undefined;
if (!verifyBearerToken) {
  console.warn('SVC-07 starting without JWT verification; authenticated routes will accept unverified requests.');
}

const app = createApp({
  ratings: new DynamoDbTripRatingRepository(documentClient),
  cases: new DynamoDbCaseRepository(documentClient),
  getTrip: createTripLookup(),
  verifyBearerToken,
});

const server = app.listen(port, host, () => {
  console.info(`SVC-07 listening on ${host}:${port}`);
});

let stopConsumer: () => Promise<void> = async () => undefined;
if (process.env.SQS_ENDPOINT) {
  void (async () => {
    try {
      // @ts-expect-error JS modules outside TS project
      const { createLocalSqs } = await import('../../../infra/local/elasticmq/routing.mjs');
      // @ts-expect-error JS modules outside TS project
      const consumer = await import('../scripts/trip-completed-consumer.mjs');
      const sqs = createLocalSqs(process.env.SQS_ENDPOINT);
      const handler = createTripCompletedHandler({ store: completedStore });
      stopConsumer = consumer.startTripCompletedConsumer({ sqs, handler });
    } catch (error) {
      console.error('SVC-07 failed to start TripCompleted consumer', error);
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
    try { documentClient.destroy(); } catch { /* ignore */ }
    if (error) {
      console.error('SVC-07 could not close the HTTP server cleanly');
      process.exitCode = 1;
    }
  });
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
