import console from 'node:console';
import process from 'node:process';
import { setTimeout } from 'node:timers/promises';
import { createLocalSqs } from '../elasticmq/routing.mjs';
import { createReceiptClient, receiveRideRequests } from './worker.mjs';

const client = createReceiptClient(process.env.DEMO_WORKER_DYNAMODB_ENDPOINT ??
  `http://127.0.0.1:${process.env.LOCAL_DYNAMODB_PORT ?? '8000'}`);
const sqs = createLocalSqs(process.env.SQS_ENDPOINT ?? 'http://127.0.0.1:9324');
let stopping = false;
const stop = () => { stopping = true; };
process.once('SIGTERM', stop);
process.once('SIGINT', stop);
try {
  while (!stopping) {
    try {
      const { accepted, rejected } = await receiveRideRequests(sqs, client);
      for (const receipt of accepted) console.info(JSON.stringify({ type: 'RideRequestedRecorded', ...receipt }));
      if (rejected) console.warn(`Rejected ${rejected} invalid ride event(s).`);
    } catch {
      console.warn('Demo worker temporarily unavailable.');
      if (!stopping) await setTimeout(1000);
    }
  }
} finally {
  client.destroy();
}
