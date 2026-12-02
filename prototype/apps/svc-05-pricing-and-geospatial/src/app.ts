import express from 'express';
import { addPricingTrace, sendPricingError } from './http/errors.js';
import { createPricingRouter } from './http/pricing-routes.js';
import { PricingService, createSeedRepository } from './domain/pricing-service.js';

const health = { service: 'svc-05', status: 'ok' };

export interface AppDependencies {
  readonly service?: PricingService;
  readonly checkReadiness?: () => Promise<boolean>;
}

function isService(value: unknown): value is PricingService {
  return value instanceof PricingService;
}

export function createApp(arg: AppDependencies | PricingService = {}) {
  const dependencies: AppDependencies = isService(arg) ? { service: arg } : arg;
  const service = dependencies.service ?? new PricingService(createSeedRepository());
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
  app.use(addPricingTrace);
  app.use(express.json({ limit: '64kb' }));
  app.use('/v1', createPricingRouter(service));
  app.use(sendPricingError);
  return app;
}

export const app = createApp();