// One-command orchestrator for the ride request vertical slice (issue #13).
// Assumes the local Docker stack is running with the `tools/demo/compose.demo.yaml`
// override and that the SVC-02 DynamoDB table has been initialised.
// Writes correlated evidence to `tools/demo/evidence/<timestamp>.json`.

import { spawn } from 'node:child_process';
import console from 'node:console';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { setTimeout as sleep } from 'node:timers/promises';
import { GetCommand } from '@aws-sdk/lib-dynamodb';
import { createRideRequestDocumentClient } from '../../apps/svc-02-ride-request/dist/infrastructure/dynamodb.js';
import { rideRequestTable } from '../../apps/svc-02-ride-request/dist/infrastructure/dynamodb-ride-request-repository.js';
import { buildRideInput, confirmRide, createRide } from './client.mjs';
import { runWorker } from './worker.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const gateway = process.env.DEMO_GATEWAY_URL ?? 'http://127.0.0.1:8080';
const sqsEndpoint = process.env.SQS_ENDPOINT ?? 'http://127.0.0.1:9324';
const evidenceDir = join(here, 'evidence');
const receiptPath = join(evidenceDir, 'worker-receipts.log');

async function waitForGatewayReady({ timeoutMs = 60_000 } = {}) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const response = await globalThis.fetch(`${gateway}/v1/ride-requests/_probe`, {
        method: 'GET',
        headers: { Authorization: 'Bearer rider-one-test-token' },
      });
      if ([200, 404, 401, 403].includes(response.status)) return;
    } catch {
      // Keep polling until the gateway responds.
    }
    await sleep(1000);
  }
  throw new Error(`Gateway ${gateway} is not responding after ${timeoutMs}ms.`);
}

async function readStoredRide(requestId) {
  const client = createRideRequestDocumentClient();
  try {
    const { Item } = await client.send(new GetCommand({
      TableName: rideRequestTable,
      Key: { request_id: requestId },
      ConsistentRead: true,
    }));
    return Item ?? null;
  } finally {
    client.destroy();
  }
}

function spawnOutboxPublisher() {
  const child = spawn('node', [
    '--env-file-if-exists=.env',
    'apps/svc-02-ride-request/scripts/publish-outbox.mjs',
  ], {
    cwd: join(here, '..', '..'),
    stdio: 'inherit',
    env: { ...process.env, SQS_ENDPOINT: sqsEndpoint },
  });
  return child;
}

async function readWorkerReceipt(eventId, { timeoutMs = 20_000 } = {}) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const content = await readFile(receiptPath, 'utf8');
      for (const line of content.split('\n')) {
        if (!line.trim()) continue;
        const entry = JSON.parse(line);
        if (entry.eventId === eventId) return entry;
      }
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    await sleep(250);
  }
  throw new Error(`No worker receipt for eventId ${eventId} after ${timeoutMs}ms.`);
}

async function main() {
  await mkdir(evidenceDir, { recursive: true });
  await rm(receiptPath, { force: true });

  console.info(`[demo] waiting for gateway at ${gateway}`);
  await waitForGatewayReady();

  const correlationId = `demo-${randomUUID()}`;
  console.info(`[demo] correlationId=${correlationId}`);

  const publisher = spawnOutboxPublisher();
  const workerAbort = new globalThis.AbortController();
  const workerPromise = runWorker({
    endpoint: sqsEndpoint,
    receiptPath,
    stopAfter: 1,
    signal: workerAbort.signal,
  }).catch((error) => {
    console.error('[demo] worker error:', error.message);
    throw error;
  });

  let created;
  let confirmed;
  let stored;
  let receipt;
  let evidenceFile;
  try {
    console.info('[demo] POST /v1/ride-requests via Traefik');
    created = await createRide({ gateway, correlationId, rideInput: buildRideInput() });
    console.info(`[demo] created requestId=${created.requestId} quoteId=${created.quoteId}`);

    console.info('[demo] POST /v1/ride-requests/:id/confirm via Traefik');
    confirmed = await confirmRide({
      gateway,
      requestId: created.requestId,
      quoteId: created.quoteId,
      correlationId,
    });
    console.info(`[demo] confirmed status=${confirmed.status}`);

    stored = await readStoredRide(created.requestId);
    if (!stored?.outboxEvent) {
      throw new Error('Expected an outbox event to be written to DynamoDB.');
    }
    console.info(`[demo] dynamodb event ${stored.outboxEvent.eventId} waiting for publisher`);

    receipt = await readWorkerReceipt(stored.outboxEvent.eventId);
    console.info(`[demo] worker acknowledged eventId=${receipt.eventId}`);

    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    evidenceFile = join(evidenceDir, `${timestamp}.json`);
    const evidence = {
      correlationId,
      client: { create: created, confirm: confirmed },
      dynamodb: {
        table: rideRequestTable,
        requestId: stored.request_id,
        status: stored.status,
        riderId: stored.riderId,
        outboxEvent: stored.outboxEvent,
        outboxPublishedAt: stored.outboxPublishedAt,
      },
      elasticmq: {
        endpoint: sqsEndpoint,
        queue: 'demo-worker-events',
        eventId: receipt.eventId,
        eventType: receipt.type,
      },
      worker: receipt,
    };
    await writeFile(evidenceFile, JSON.stringify(evidence, null, 2) + '\n', 'utf8');
    console.info(`[demo] evidence written to ${evidenceFile}`);
  } finally {
    workerAbort.abort();
    try { await workerPromise; } catch { /* abort is the normal termination signal */ }
    publisher.kill('SIGTERM');
    await new Promise((resolve) => publisher.once('exit', resolve));
  }
}

main().catch((error) => {
  console.error('[demo] failed:', error.message);
  process.exitCode = 1;
});
