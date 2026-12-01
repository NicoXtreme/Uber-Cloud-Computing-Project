import console from 'node:console';
import process from 'node:process';
import { setTimeout } from 'node:timers/promises';
import { createLocalSqs } from '../../../infra/local/elasticmq/routing.mjs';
import { createRideRequestDocumentClient } from '../dist/infrastructure/dynamodb.js';
import { publishPendingRideEvents } from './ride-event-outbox.mjs';

const sqs = createLocalSqs(process.env.SQS_ENDPOINT ?? 'http://127.0.0.1:9324');
const client = createRideRequestDocumentClient();
let stopping = false;
const stop = () => { stopping = true; };
process.once('SIGTERM', stop);
process.once('SIGINT', stop);
try {
  while (!stopping) {
    try {
      const { deferred } = await publishPendingRideEvents(client, sqs);
      if (deferred) console.warn(`Deferred ${deferred} ride event publication(s).`);
    } catch {
      console.warn('Ride event outbox is temporarily unavailable.');
    }
    if (!stopping) await setTimeout(1000);
  }
} finally {
  client.destroy();
}
