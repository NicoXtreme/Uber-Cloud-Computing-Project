// Local-demo wiring for the ride-request vertical slice (issue #13).
// Only loaded when SVC_02_LOCAL_DEMO=1. Never use outside the local profile.

import { randomUUID } from 'node:crypto';
import { DescribeTableCommand } from '@aws-sdk/client-dynamodb';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import type { RideRoutesDependencies } from './http/ride-request-routes.js';
import { createRideRequestDocumentClient } from './infrastructure/dynamodb.js';
import { DynamoDbRideRequestRepository, rideRequestTable } from './infrastructure/dynamodb-ride-request-repository.js';

export const DEMO_RIDER_TOKEN = 'rider-one-test-token';
export const DEMO_RIDER_SUBJECT = 'rider-001';

const demoPrincipals = new Map([
  [DEMO_RIDER_TOKEN, { subject: DEMO_RIDER_SUBJECT, role: 'rider' }],
]);

async function verifyDemoBearer(token: string) {
  return demoPrincipals.get(token) ?? null;
}

async function demoQuote() {
  return {
    id: randomUUID(),
    fare: { amountMinor: 1250, currency: 'USD' },
    etaSeconds: 420,
    expiresAt: new Date(Date.now() + 300_000).toISOString(),
  };
}

export type LocalDemoDependencies = RideRoutesDependencies & {
  checkReadiness: () => Promise<boolean>;
  close: () => void;
};

export function createLocalDemoDependencies(client?: DynamoDBDocumentClient): LocalDemoDependencies {
  const dynamodb = client ?? createRideRequestDocumentClient();
  return {
    repository: new DynamoDbRideRequestRepository(dynamodb),
    verifyBearerToken: verifyDemoBearer,
    getQuote: demoQuote,
    checkReadiness: async () => {
      const { Table } = await dynamodb.send(new DescribeTableCommand({ TableName: rideRequestTable }));
      return Table?.TableStatus === 'ACTIVE';
    },
    close: () => dynamodb.destroy(),
  };
}
