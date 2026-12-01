import { DescribeTableCommand } from '@aws-sdk/client-dynamodb';
import express from 'express';
import { createNotificationRouter } from './http/notification-routes.js';
import type { NotificationRoutesDependencies } from './http/notification-routes.js';
import { createNotificationDocumentClient, notificationHistoryIndex, notificationTable } from './infrastructure/dynamodb.js';
import { DynamoDbMessageLogRepository } from './infrastructure/message-log-repository.js';
import { DynamoDbNotificationPreferencesRepository } from './infrastructure/notification-preferences-repository.js';

const health = { service: 'svc-08', status: 'ok' };
const dynamodb = createNotificationDocumentClient();

export function createApp(checkReadiness: () => Promise<boolean>, dependencies?: NotificationRoutesDependencies) {
  const app = express();
  app.get('/health/live', (_request, response) => {
    response.json(health);
  });
  app.get('/health/ready', async (_request, response) => {
    try {
      if (await checkReadiness()) {
        response.json(health);
        return;
      }
    } catch {
      // Keep dependency details private.
    }
    response.status(503).json({ service: health.service, status: 'unavailable' });
  });
  if (dependencies) app.use('/v1/users', createNotificationRouter(dependencies));
  return app;
}

export const app = createApp(async () => {
  const { Table } = await dynamodb.send(new DescribeTableCommand({ TableName: notificationTable }));
  return Table?.TableStatus === 'ACTIVE' && (Table.GlobalSecondaryIndexes ?? []).some(
    (index) => index.IndexName === notificationHistoryIndex && index.IndexStatus === 'ACTIVE',
  );
}, {
  preferences: new DynamoDbNotificationPreferencesRepository(dynamodb),
  logs: new DynamoDbMessageLogRepository(dynamodb),
});

export function closeDynamoDb() {
  dynamodb.destroy();
}
