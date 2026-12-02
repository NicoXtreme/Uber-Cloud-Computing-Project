import { createApp } from './app.js';
import { createPaymentPool } from './infrastructure/postgres.js';
import { PostgresPaymentOrderRepository } from './infrastructure/postgres-payment-order-repository.js';
import { PostgresPaymentEventRepository } from './infrastructure/postgres-payment-event-repository.js';

const host = process.env.HOST ?? '127.0.0.1';
const port = Number(process.env.SVC_06_PORT ?? 3006);

const pool = createPaymentPool();
const app = createApp({
  orders: new PostgresPaymentOrderRepository(pool),
  events: new PostgresPaymentEventRepository(pool),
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

const shutdown = () => {
  process.off('SIGINT', shutdown);
  process.off('SIGTERM', shutdown);
  const timeout = setTimeout(() => server.closeAllConnections(), 5000).unref();
  server.close((error) => {
    clearTimeout(timeout);
    void pool.end();
    if (error) {
      console.error('SVC-06 could not close the HTTP server cleanly');
      process.exitCode = 1;
    }
  });
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
