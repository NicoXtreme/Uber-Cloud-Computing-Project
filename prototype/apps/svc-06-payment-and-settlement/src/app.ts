import express from 'express';
import type { PaymentOrderRepository } from './domain/payment-order.js';
import type { PaymentEventRepository } from './domain/payment-event.js';
import { addPaymentTrace, sendPaymentError } from './http/errors.js';
import {
  createPaymentRouter,
  paymentPath,
  type VerifyBearerToken,
} from './http/payment-routes.js';

const health = { service: 'svc-06', status: 'ok' };

export interface AppDependencies {
  readonly orders?: PaymentOrderRepository;
  readonly events?: PaymentEventRepository;
  readonly verifyBearerToken?: VerifyBearerToken;
  readonly checkReadiness?: () => Promise<boolean>;
}

export function createApp(dependencies: AppDependencies = {}) {
  const app = express();
  app.get('/health/live', (_request, response) => {
    response.json(health);
  });
  app.get('/health/ready', async (_request, response) => {
    if (!dependencies.checkReadiness) {
      response.json(health);
      return;
    }
    try {
      if (await dependencies.checkReadiness()) {
        response.json(health);
        return;
      }
    } catch {
      // Dependency failures are reported without storage details.
    }
    response.status(503).json({ service: health.service, status: 'unavailable' });
  });
  app.use(addPaymentTrace);
  if (dependencies.orders && dependencies.events) {
    app.use(
      paymentPath,
      createPaymentRouter({
        orders: dependencies.orders,
        events: dependencies.events,
        verifyBearerToken: dependencies.verifyBearerToken,
      }),
    );
  }
  app.use(sendPaymentError);
  return app;
}

// Preserved for backward compatibility with any callers importing `app`.
export const app = createApp();
