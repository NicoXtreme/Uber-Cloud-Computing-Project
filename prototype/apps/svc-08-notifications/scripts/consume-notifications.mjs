import console from 'node:console';
import process from 'node:process';
import { setTimeout } from 'node:timers/promises';
import { createLocalSqs } from '../../../infra/local/elasticmq/routing.mjs';
import { createNotificationDocumentClient } from '../dist/infrastructure/dynamodb.js';
import { DynamoDbMessageLogRepository } from '../dist/infrastructure/message-log-repository.js';
import { DynamoDbNotificationPreferencesRepository } from '../dist/infrastructure/notification-preferences-repository.js';
import { SimulatedDeliveryProvider } from '../dist/infrastructure/simulated-delivery-provider.js';
import { pollNotificationEvents } from './notification-event-consumer.mjs';

const sqs = createLocalSqs(process.env.SQS_ENDPOINT ?? 'http://127.0.0.1:9324');
const client = createNotificationDocumentClient();
const dependencies = {
  logs: new DynamoDbMessageLogRepository(client),
  preferences: new DynamoDbNotificationPreferencesRepository(client),
  provider: new SimulatedDeliveryProvider(),
};
let stopping = false;
const stop = () => { stopping = true; };
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
try {
  while (!stopping) {
    try {
      await pollNotificationEvents(sqs, dependencies);
    } catch {
      console.warn('A notification event could not be processed. Unacknowledged messages remain eligible for redelivery.');
      if (!stopping) await setTimeout(1000);
    }
  }
} finally {
  client.destroy();
}
