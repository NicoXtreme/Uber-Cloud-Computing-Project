const host = process.env.HOST ?? '127.0.0.1';
const port = Number(process.env.SVC_02_PORT ?? 3002);
const demoMode = process.env.SVC_02_LOCAL_DEMO === '1';

async function loadApp() {
  if (demoMode) {
    const { createApp } = await import('./app.js');
    const { createLocalDemoDependencies } = await import('./local-demo.js');
    const deps = createLocalDemoDependencies();
    return { app: createApp(deps), close: deps.close };
  }
  const { app, closeDynamoDb } = await import('./app.js');
  return { app, close: closeDynamoDb };
}

void (async () => {
  const { app, close } = await loadApp();
  let stopPolling = () => undefined;
  if (process.env.SQS_ENDPOINT) {
    // @ts-expect-error JS modules outside TS project
    const { createLocalSqs } = await import('../../../infra/local/elasticmq/routing.mjs');
    // @ts-expect-error JS modules outside TS project
    const { pollMatchingOutcomes } = await import('../scripts/matching-consumer.mjs');
    // @ts-expect-error JS modules outside TS project
    const { publishPendingRideEvents } = await import('../scripts/ride-event-outbox.mjs');
    const { createRideRequestDocumentClient } = await import('./infrastructure/dynamodb.js');
    const { DynamoDbRideRequestRepository } = await import('./infrastructure/dynamodb-ride-request-repository.js');
    const sqs = createLocalSqs(process.env.SQS_ENDPOINT);
    const client = createRideRequestDocumentClient();
    const repository = new DynamoDbRideRequestRepository(client);
    let active = true;
    let pollingInFlight = false;
    let publishingInFlight = false;
    const timer = setInterval(() => {
      if (!active) return;
      if (!pollingInFlight) {
        pollingInFlight = true;
        void pollMatchingOutcomes(sqs, repository)
          .catch((error: unknown) => { console.warn('SVC-02 pollMatchingOutcomes failed', error); })
          .finally(() => { pollingInFlight = false; });
      }
      if (!publishingInFlight) {
        publishingInFlight = true;
        void publishPendingRideEvents(client, sqs)
          .catch((error: unknown) => { console.warn('SVC-02 publishPendingRideEvents failed', error); })
          .finally(() => { publishingInFlight = false; });
      }
    }, 1000);
    timer.unref?.();
    stopPolling = () => { active = false; clearInterval(timer); client.destroy(); };
  }

  const server = app.listen(port, host, () => {
    console.info(`SVC-02 listening on ${host}:${port}${demoMode ? ' (local demo mode)' : ''}`);
  });

  const shutdown = () => {
    process.off('SIGINT', shutdown);
    process.off('SIGTERM', shutdown);
    stopPolling();
    const timeout = setTimeout(() => server.closeAllConnections(), 5000).unref();
    server.close((error) => {
      clearTimeout(timeout);
      close();
      if (error) {
        console.error('SVC-02 could not close the HTTP server cleanly');
        process.exitCode = 1;
      }
    });
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
})();
