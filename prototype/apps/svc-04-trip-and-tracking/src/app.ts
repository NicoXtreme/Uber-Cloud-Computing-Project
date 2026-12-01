import express from 'express';
import { createTripRouter, tripsPath } from './http/trip-routes.js';
import type { TripRoutesDependencies } from './http/trip-routes.js';
import { createTripDocumentClient } from './infrastructure/dynamodb.js';
import { DynamoDbTripRepository } from './infrastructure/dynamodb-trip-repository.js';
import { DynamoDbTripTelemetryRepository } from './infrastructure/dynamodb-trip-telemetry-repository.js';

const health = { service: 'svc-04', status: 'ok' };
const documentClient = createTripDocumentClient();

export function createApp(dependencies: TripRoutesDependencies) {
  const app = express();
  app.get(['/health/live', '/health/ready'], (_request, response) => {
    response.json(health);
  });
  app.use(tripsPath, createTripRouter(dependencies));
  return app;
}

export const app = createApp({
  repository: new DynamoDbTripRepository(documentClient),
  telemetryRepository: new DynamoDbTripTelemetryRepository(documentClient),
});
