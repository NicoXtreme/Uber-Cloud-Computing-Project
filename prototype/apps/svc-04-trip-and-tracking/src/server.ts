import { createApp } from './app.js';
import { createTripDocumentClient } from './infrastructure/dynamodb.js';
import { DynamoDbTripRepository } from './infrastructure/dynamodb-trip-repository.js';
import { DynamoDbTripTelemetryRepository } from './infrastructure/dynamodb-trip-telemetry-repository.js';
import { createSharedJwtVerifier } from './infrastructure/jwt-verifier.js';

const host = process.env.HOST ?? '127.0.0.1';
const port = Number(process.env.SVC_04_PORT ?? 3004);

const client = createTripDocumentClient();
const repository = new DynamoDbTripRepository(client);
const telemetryRepository = new DynamoDbTripTelemetryRepository(client);
const verifyBearerToken = process.env.SVC_01_JWT_SECRET ? createSharedJwtVerifier() : undefined;

const app = createApp({ repository, telemetryRepository, verifyBearerToken });

const server = app.listen(port, host, () => {
  console.info(`SVC-04 listening on ${host}:${port}`);
});

let stopPolling = () => undefined;
if (process.env.SQS_ENDPOINT) {
  void (async () => {
    try {
      // @ts-expect-error JS modules outside TS project
      const { createLocalSqs } = await import('../../../infra/local/elasticmq/routing.mjs');
      // @ts-expect-error JS modules outside TS project
      const { pollRideMatched } = await import('../scripts/matched-trip-consumer.mjs');
      // @ts-expect-error JS modules outside TS project
      const { publishPendingTripEvents } = await import('../scripts/trip-event-outbox.mjs');
      const sqs = createLocalSqs(process.env.SQS_ENDPOINT);
      let active = true;
      const consumerTimer = setInterval(() => {
        if (!active) return;
        void pollRideMatched(sqs, repository).catch(() => undefined);
      }, 1000);
      const outboxTimer = setInterval(() => {
        if (!active) return;
        void publishPendingTripEvents(client, sqs).catch(() => undefined);
      }, 1500);
      consumerTimer.unref?.();
      outboxTimer.unref?.();
      stopPolling = () => {
        active = false;
        clearInterval(consumerTimer);
        clearInterval(outboxTimer);
      };
    } catch (error) {
      console.error('SVC-04 failed to start event loops', error);
    }
  })();
}

const shutdown = () => {
  process.off('SIGINT', shutdown);
  process.off('SIGTERM', shutdown);
  stopPolling();
  const timeout = setTimeout(() => server.closeAllConnections(), 5000).unref();
  server.close((error) => {
    clearTimeout(timeout);
    client.destroy();
    if (error) {
      console.error('SVC-04 could not close the HTTP server cleanly');
      process.exitCode = 1;
    }
  });
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
