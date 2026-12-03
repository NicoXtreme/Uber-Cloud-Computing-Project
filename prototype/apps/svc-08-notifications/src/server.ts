import { app, closeDynamoDb, eventJournal } from './app.js';

const host = process.env.HOST ?? '127.0.0.1';
const port = Number(process.env.SVC_08_PORT ?? 3008);

const server = app.listen(port, host, () => {
  console.info(`SVC-08 listening on ${host}:${port}`);
});

const stopConsumers: Array<() => Promise<void>> = [];

if (process.env.SQS_ENDPOINT) {
  void (async () => {
    try {
      // @ts-expect-error JS modules outside TS project
      const { createLocalSqs } = await import('../../../infra/local/elasticmq/routing.mjs');
      const sqs = createLocalSqs(process.env.SQS_ENDPOINT);

      // @ts-expect-error JS modules outside TS project
      const journal = await import('../scripts/event-journal-consumer.mjs');
      stopConsumers.push(journal.startEventJournalConsumer({ sqs, journal: eventJournal }));
    } catch (error) {
      console.error('SVC-08 failed to start event-journal consumer', error);
    }
  })();

  void (async () => {
    try {
      // @ts-expect-error JS modules outside TS project
      const { createLocalSqs } = await import('../../../infra/local/elasticmq/routing.mjs');
      const { createNotificationDocumentClient } = await import('./infrastructure/dynamodb.js');
      const { DynamoDbMessageLogRepository } = await import('./infrastructure/message-log-repository.js');
      const { DynamoDbNotificationPreferencesRepository } = await import('./infrastructure/notification-preferences-repository.js');
      const { SimulatedDeliveryProvider } = await import('./infrastructure/simulated-delivery-provider.js');
      const { InMemoryIdempotencyStore } = await import('./infrastructure/in-memory-idempotency-store.js');
      // @ts-expect-error JS modules outside TS project
      const { startNotificationConsumer } = await import('../scripts/notification-event-consumer.mjs');

      const sqs = createLocalSqs(process.env.SQS_ENDPOINT);
      const client = createNotificationDocumentClient();
      const dependencies = {
        logs: new DynamoDbMessageLogRepository(client),
        preferences: new DynamoDbNotificationPreferencesRepository(client),
        provider: new SimulatedDeliveryProvider(),
      };
      const stop = startNotificationConsumer({ sqs, dependencies, idempotencyStore: new InMemoryIdempotencyStore() });
      stopConsumers.push(async () => { await stop(); client.destroy(); });
    } catch (error) {
      console.error('SVC-08 failed to start notification event consumer', error);
    }
  })();
}

function shutdown() {
  process.off('SIGINT', shutdown);
  process.off('SIGTERM', shutdown);
  const timeout = setTimeout(() => server.closeAllConnections(), 5000).unref();
  server.close(async (error) => {
    clearTimeout(timeout);
    for (const stop of stopConsumers) {
      try { await stop(); } catch { /* ignore */ }
    }
    closeDynamoDb();
    if (error) {
      console.error('SVC-08 could not close the HTTP server cleanly');
      process.exitCode = 1;
    }
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
