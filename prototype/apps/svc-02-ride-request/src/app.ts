import { DescribeTableCommand } from '@aws-sdk/client-dynamodb';
import express from 'express';
import { createRideRequestRouter, rideRequestsPath } from './http/ride-request-routes.js';
import type { RideRoutesDependencies } from './http/ride-request-routes.js';
import { createRideRequestDocumentClient } from './infrastructure/dynamodb.js';
import { DynamoDbRideRequestRepository, rideRequestTable } from './infrastructure/dynamodb-ride-request-repository.js';
import { createPricingHttpClient } from './infrastructure/pricing-http-client.js';
import { createSharedJwtVerifier } from './infrastructure/jwt-verifier.js';

const health = { service: 'svc-02', status: 'ok' };

export function createApp(dependencies: RideRoutesDependencies & { checkReadiness?: () => Promise<boolean> }) {
  const app = express();
  app.get('/health/live', (_request, response) => {
    response.json(health);
  });
  app.get('/health/ready', async (_request, response) => {
    try {
      if (await dependencies.checkReadiness?.()) {
        response.json(health);
        return;
      }
    } catch {
      // Dependency failures are reported without storage details.
    }
    response.status(503).json({ service: health.service, status: 'unavailable' });
  });
  app.use(rideRequestsPath, createRideRequestRouter(dependencies));
  return app;
}

const dynamodb = createRideRequestDocumentClient();

export const app = createApp({
  repository: new DynamoDbRideRequestRepository(dynamodb),
  getQuote: createPricingHttpClient(),
  verifyBearerToken: process.env.SVC_01_JWT_SECRET ? createSharedJwtVerifier() : undefined,
  checkReadiness: async () => {
    const { Table } = await dynamodb.send(new DescribeTableCommand({ TableName: rideRequestTable }));
    return Table?.TableStatus === 'ACTIVE';
  },
});

export function closeDynamoDb() {
  dynamodb.destroy();
}
