import { createApp } from './app.js';
import { PricingService } from './domain/pricing-service.js';
import { createPricingPool } from './infrastructure/postgres.js';
import { PostgresPricingRepository } from './infrastructure/postgres-pricing-repository.js';

const host = process.env.HOST ?? '127.0.0.1';
const port = Number(process.env.SVC_05_PORT ?? 3005);

const pool = createPricingPool();
const app = createApp({
  service: new PricingService(new PostgresPricingRepository(pool)),
  checkReadiness: async () => {
    const { rows } = await pool.query<{ ready: boolean }>(
      `SELECT EXISTS (SELECT FROM pg_tables WHERE schemaname = current_schema() AND tablename = 'service_zones') AS ready`,
    );
    return rows[0]?.ready === true;
  },
});

const server = app.listen(port, host, () => {
  console.info(`SVC-05 listening on ${host}:${port}`);
});

const shutdown = () => {
  process.off('SIGINT', shutdown);
  process.off('SIGTERM', shutdown);
  const timeout = setTimeout(() => server.closeAllConnections(), 5000).unref();
  server.close((error) => {
    clearTimeout(timeout);
    void pool.end();
    if (error) {
      console.error('SVC-05 could not close the HTTP server cleanly');
      process.exitCode = 1;
    }
  });
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);