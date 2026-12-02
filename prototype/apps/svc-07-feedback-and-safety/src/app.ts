import express from 'express';
import { createCaseRouter } from './http/case-routes.js';
import { createRatingRouter } from './http/rating-routes.js';
import type { RatingRoutesDependencies } from './http/rating-routes.js';
import type { CaseRepository } from './domain/case-repository.js';
import { createRatingDocumentClient } from './infrastructure/dynamodb.js';
import { DynamoDbCaseRepository } from './infrastructure/dynamodb-case-repository.js';
import { DynamoDbTripRatingRepository } from './infrastructure/dynamodb-trip-rating-repository.js';
import { createTripLookup } from './infrastructure/trip-http-client.js';

const health = { service: 'svc-07', status: 'ok' };

export type AppDependencies = RatingRoutesDependencies & Readonly<{ cases?: CaseRepository }>;

export function createApp(dependencies: AppDependencies) {
  const app = express();
  app.get(['/health/live', '/health/ready'], (_request, response) => {
    response.json(health);
  });
  app.use('/v1', createRatingRouter(dependencies));
  if (dependencies.cases) {
    app.use('/v1', createCaseRouter({
      cases: dependencies.cases,
      getTrip: dependencies.getTrip,
      verifyBearerToken: dependencies.verifyBearerToken,
    }));
  }
  return app;
}

const documentClient = createRatingDocumentClient();
export const app = createApp({
  ratings: new DynamoDbTripRatingRepository(documentClient),
  cases: new DynamoDbCaseRepository(documentClient),
  getTrip: createTripLookup(),
});
