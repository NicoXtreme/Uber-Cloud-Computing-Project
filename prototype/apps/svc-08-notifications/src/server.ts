import { app, closeDynamoDb, eventJournal } from './app.js';

const host = process.env.HOST ?? '127.0.0.1';
const port = Number(process.env.SVC_08_PORT ?? 3008);

const server = app.listen(port, host, () => {
  console.info(`SVC-08 listening on ${host}:${port}`);
});

let stopConsumer: () => Promise<void> = async () => undefined;
if (process.env.SQS_ENDPOINT) {
  void (async () => {
    try {
      // @ts-expect-error JS modules outside TS project
      const { createLocalSqs } = await import('../../../infra/local/elasticmq/routing.mjs');
      // @ts-expect-error JS modules outside TS project
      const consumer = await import('../scripts/event-journal-consumer.mjs');
      const sqs = createLocalSqs(process.env.SQS_ENDPOINT);
      stopConsumer = consumer.startEventJournalConsumer({ sqs, journal: eventJournal });
    } catch (error) {
      console.error('SVC-08 failed to start event-journal consumer', error);
    }
  })();
}

function shutdown() {
  process.off('SIGINT', shutdown);
  process.off('SIGTERM', shutdown);
  const timeout = setTimeout(() => server.closeAllConnections(), 5000).unref();
  server.close(async (error) => {
    clearTimeout(timeout);
    try { await stopConsumer(); } catch { /* ignore */ }
    closeDynamoDb();
    if (error) {
      console.error('SVC-08 could not close the HTTP server cleanly');
      process.exitCode = 1;
    }
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
