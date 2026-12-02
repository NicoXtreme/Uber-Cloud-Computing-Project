import express from 'express';
import { addPricingTrace, sendPricingError } from './http/errors.js';
import { createPricingRouter } from './http/pricing-routes.js';
import { PricingService, createSeedRepository } from './domain/pricing-service.js';

const health = { service: 'svc-05', status: 'ok' };

export function createApp(service = new PricingService(createSeedRepository())) {
  const app = express();
  app.get(['/health/live', '/health/ready'], (_request, response) => {
    response.json(health);
  });
  app.use(addPricingTrace);
  app.use(express.json({ limit: '64kb' }));
  app.use('/v1', createPricingRouter(service));
  app.use(sendPricingError);
  return app;
}

export const app = createApp();