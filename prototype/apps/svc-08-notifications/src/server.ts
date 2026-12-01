import { app, closeDynamoDb } from './app.js';

const host = process.env.HOST ?? '127.0.0.1';
const port = Number(process.env.SVC_08_PORT ?? 3008);

const server = app.listen(port, host, () => {
  console.info(`SVC-08 listening on ${host}:${port}`);
});

function shutdown() {
  process.off('SIGINT', shutdown);
  process.off('SIGTERM', shutdown);
  const timeout = setTimeout(() => server.closeAllConnections(), 5000).unref();
  server.close((error) => {
    clearTimeout(timeout);
    closeDynamoDb();
    if (error) {
      console.error('SVC-08 could not close the HTTP server cleanly');
      process.exitCode = 1;
    }
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
