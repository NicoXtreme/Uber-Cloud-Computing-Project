import express from 'express';
import { createRatingRouter } from './http/rating-routes.js';
import { createRatingDocumentClient } from './infrastructure/dynamodb.js';
import { DynamoDbTripRatingRepository } from './infrastructure/dynamodb-trip-rating-repository.js';
import { createTripLookup } from './infrastructure/trip-http-client.js';
import type { RatingRoutesDependencies } from './http/rating-routes.js';

const health = { service: 'svc-07', status: 'ok' };

export function createApp(dependencies: RatingRoutesDependencies) {
  const app = express();
  app.get(['/health/live', '/health/ready'], (_request, response) => {
    response.json(health);
  });
  app.use('/v1/trips', createRatingRouter(dependencies));
  return app;
}

const documentClient = createRatingDocumentClient();
export const app = createApp({
  ratings: new DynamoDbTripRatingRepository(documentClient),
  getTrip: createTripLookup(),
});
