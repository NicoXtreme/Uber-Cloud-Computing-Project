import { DescribeTableCommand } from '@aws-sdk/client-dynamodb';
import express from 'express';
import { createNotificationDocumentClient, notificationHistoryIndex, notificationTable } from './infrastructure/dynamodb.js';

const health = { service: 'svc-08', status: 'ok' };
const dynamodb = createNotificationDocumentClient();

export function createApp(checkReadiness: () => Promise<boolean>) {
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
  return app;
}

export const app = createApp(async () => {
  const { Table } = await dynamodb.send(new DescribeTableCommand({ TableName: notificationTable }));
  return Table?.TableStatus === 'ACTIVE' && (Table.GlobalSecondaryIndexes ?? []).some(
    (index) => index.IndexName === notificationHistoryIndex && index.IndexStatus === 'ACTIVE',
  );
});

export function closeDynamoDb() {
  dynamodb.destroy();
}
