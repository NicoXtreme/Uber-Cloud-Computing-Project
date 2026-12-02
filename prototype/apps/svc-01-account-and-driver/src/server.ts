import { createPostgresBackedApp } from './app.js';
import { loadTokenConfig } from './auth/jwt.js';
import { createAccountPool } from './infrastructure/postgres.js';

const host = process.env.HOST ?? '127.0.0.1';
const port = Number(process.env.SVC_01_PORT ?? 3001);

const pool = createAccountPool();
const tokens = loadTokenConfig();
const app = createPostgresBackedApp(pool, tokens);

const server = app.listen(port, host, () => {
  console.info(`SVC-01 listening on ${host}:${port}`);
});

const shutdown = () => {
  process.off('SIGINT', shutdown);
  process.off('SIGTERM', shutdown);
  const timeout = setTimeout(() => server.closeAllConnections(), 5000).unref();
  server.close((error) => {
    clearTimeout(timeout);
    void pool.end();
    if (error) {
      console.error('SVC-01 could not close the HTTP server cleanly');
      process.exitCode = 1;
    }
  });
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
