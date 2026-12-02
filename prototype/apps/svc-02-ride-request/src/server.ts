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

  const server = app.listen(port, host, () => {
    console.info(`SVC-02 listening on ${host}:${port}${demoMode ? ' (local demo mode)' : ''}`);
  });

  const shutdown = () => {
    process.off('SIGINT', shutdown);
    process.off('SIGTERM', shutdown);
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
