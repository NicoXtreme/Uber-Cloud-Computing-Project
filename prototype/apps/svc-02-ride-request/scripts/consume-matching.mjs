import console from 'node:console';
import process from 'node:process';
import { setTimeout } from 'node:timers/promises';
import { createLocalSqs } from '../../../infra/local/elasticmq/routing.mjs';
import { createRideRequestDocumentClient } from '../dist/infrastructure/dynamodb.js';
import { DynamoDbRideRequestRepository } from '../dist/infrastructure/dynamodb-ride-request-repository.js';
import { pollMatchingOutcomes } from './matching-consumer.mjs';

const sqs = createLocalSqs(process.env.SQS_ENDPOINT ?? 'http://127.0.0.1:9324');
const client = createRideRequestDocumentClient();
const repository = new DynamoDbRideRequestRepository(client);
let stopping = false;
const stop = () => { stopping = true; };
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
try {
  while (!stopping) {
    try {
      await pollMatchingOutcomes(sqs, repository);
    } catch {
      console.warn('A matching outcome could not be processed. Unacknowledged messages remain eligible for redelivery.');
      if (!stopping) await setTimeout(1000);
    }
  }
} finally {
  client.destroy();
}
