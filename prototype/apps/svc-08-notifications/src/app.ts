import { DescribeTableCommand } from '@aws-sdk/client-dynamodb';
import express from 'express';
import { InMemoryEventJournal } from './application/event-journal.js';
import { createEventJournalRouter } from './http/event-journal-routes.js';
import { createNotificationRouter } from './http/notification-routes.js';
import type { NotificationRoutesDependencies } from './http/notification-routes.js';
import { createNotificationDocumentClient, notificationHistoryIndex, notificationTable } from './infrastructure/dynamodb.js';
import { DynamoDbMessageLogRepository } from './infrastructure/message-log-repository.js';
import { DynamoDbNotificationPreferencesRepository } from './infrastructure/notification-preferences-repository.js';
import { createSharedJwtVerifier } from './infrastructure/jwt-verifier.js';

const health = { service: 'svc-08', status: 'ok' };
const dynamodb = createNotificationDocumentClient();
const verifyAccessToken = process.env.SVC_01_JWT_SECRET ? createSharedJwtVerifier() : undefined;
export const eventJournal = new InMemoryEventJournal();

export function createApp(checkReadiness: () => Promise<boolean>, dependencies?: NotificationRoutesDependencies, journal?: InMemoryEventJournal) {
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
  if (journal && process.env.SVC_08_EXPOSE_INTERNAL === '1') {
    app.use('/v1', createEventJournalRouter(journal));
  }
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
  verifyBearerToken: verifyAccessToken ? async (token) => {
    const principal = await verifyAccessToken(token);
    return principal ? { userId: principal.subject } : null;
  } : undefined,
}, eventJournal);

export function closeDynamoDb() {
  dynamodb.destroy();
}
