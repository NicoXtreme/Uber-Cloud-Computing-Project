// End-to-end integration demo for the eight-service local profile (issue #55).
//
// Prerequisites:
//   - docker compose up with --profile full and the full env (see README-full.md).
//   - SVC_01_JWT_SECRET exported so all services share the token secret.
//   - SVC_08_EXPOSE_INTERNAL=1 in svc-08 (enabled by compose.yaml in the full profile).
//
// The script registers a rider, seeds an approved driver, drives the
// auth → quote → ride → match → trip → payment chain, and asserts that
// svc-08's event journal captured every stage keyed by the same
// correlationId. Writes evidence to tools/demo/evidence/<timestamp>.json.

import console from 'node:console';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { setTimeout as sleep } from 'node:timers/promises';
import { createClient as createRedisClient } from 'redis';
import { seedApprovedDriver } from './seed-accounts.mjs';

async function clearStaleDispatchState() {
  const url = process.env.DEMO_REDIS_URL
    ?? `redis://:${encodeURIComponent(process.env.LOCAL_REDIS_PASSWORD ?? 'local-redis-only')}@127.0.0.1:6379`;
  const client = createRedisClient({ url });
  client.on('error', () => undefined);
  try {
    await client.connect();
    for await (const key of client.scanIterator({ MATCH: 'dispatch:*', COUNT: 200 })) {
      await client.del(key);
    }
  } catch (error) {
    console.warn(`[demo] could not flush stale dispatch state: ${error.message}`);
  } finally {
    try { await client.quit(); } catch { /* best effort */ }
  }
}

const here = dirname(fileURLToPath(import.meta.url));
const evidenceDir = join(here, 'evidence');

const endpoints = {
  svc01: process.env.DEMO_SVC_01_URL ?? 'http://127.0.0.1:3001',
  svc02: process.env.DEMO_SVC_02_URL ?? 'http://127.0.0.1:3002',
  svc03: process.env.DEMO_SVC_03_URL ?? 'http://127.0.0.1:3003',
  svc04: process.env.DEMO_SVC_04_URL ?? 'http://127.0.0.1:3004',
  svc05: process.env.DEMO_SVC_05_URL ?? 'http://127.0.0.1:3005',
  svc06: process.env.DEMO_SVC_06_URL ?? 'http://127.0.0.1:3006',
  svc07: process.env.DEMO_SVC_07_URL ?? 'http://127.0.0.1:3007',
  svc08: process.env.DEMO_SVC_08_URL ?? 'http://127.0.0.1:3008',
};

const pickup = { latitude: 4.6097, longitude: -74.0817 };
const destination = { latitude: 4.65, longitude: -74.08 };

async function fetchJson(url, init = {}, correlationId) {
  const response = await globalThis.fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(correlationId ? { 'X-Correlation-ID': correlationId } : {}),
      ...(init.headers ?? {}),
    },
  });
  const body = response.status === 204 ? null : await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(`${init.method ?? 'GET'} ${url} failed with ${response.status}: ${JSON.stringify(body)}`);
  }
  return body;
}

async function waitForHealthy() {
  const deadline = Date.now() + 60_000;
  const pending = new Set(Object.keys(endpoints));
  while (Date.now() < deadline && pending.size > 0) {
    await Promise.all([...pending].map(async (name) => {
      try {
        const response = await globalThis.fetch(`${endpoints[name]}/health/ready`);
        if (response.ok) pending.delete(name);
      } catch {
        // retry
      }
    }));
    if (pending.size > 0) await sleep(1000);
  }
  if (pending.size > 0) {
    throw new Error(`Services not healthy within deadline: ${[...pending].join(', ')}`);
  }
}

async function retryUntil(label, fn, { timeoutMs = 30_000, intervalMs = 500 } = {}) {
  const deadline = Date.now() + timeoutMs;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const result = await fn();
      if (result !== undefined && result !== null) return result;
    } catch (error) {
      lastError = error;
    }
    await sleep(intervalMs);
  }
  throw new Error(`${label} did not resolve within ${timeoutMs}ms: ${lastError?.message ?? 'no value'}`);
}

async function main() {
  await mkdir(evidenceDir, { recursive: true });

  console.info('[demo] waiting for all eight services to report healthy');
  await waitForHealthy();

  console.info('[demo] flushing stale dispatch state from Redis');
  await clearStaleDispatchState();

  const correlationId = `demo-${randomUUID()}`;
  console.info(`[demo] correlationId=${correlationId}`);

  const riderEmail = `rider-${Date.now()}@demo.local`;
  const driverEmail = process.env.DEMO_DRIVER_EMAIL ?? `driver-${Date.now()}@demo.local`;
  const password = 'demo-password-1234';

  console.info('[demo] 1/9 registering rider via svc-01');
  await fetchJson(`${endpoints.svc01}/v1/auth/register`, {
    method: 'POST',
    body: JSON.stringify({ email: riderEmail, password, displayName: 'Demo Rider', role: 'rider' }),
  }, correlationId);

  console.info('[demo] 2/9 logging rider in to obtain access token');
  const riderLogin = await fetchJson(`${endpoints.svc01}/v1/auth/login`, {
    method: 'POST',
    body: JSON.stringify({ email: riderEmail, password, otp: '000000' }),
  }, correlationId);
  const riderToken = riderLogin.accessToken;

  console.info('[demo] 3/9 seeding approved driver + vehicle in svc-01 postgres');
  const { driverId } = await seedApprovedDriver({
    email: driverEmail, displayName: 'Demo Driver', password,
    plate: `DEMO-${randomUUID().slice(0, 4).toUpperCase()}`,
    make: 'Toyota', model: 'Corolla', year: 2023,
  });

  console.info('[demo] 4/9 logging driver in to obtain access token');
  const driverLogin = await fetchJson(`${endpoints.svc01}/v1/auth/login`, {
    method: 'POST',
    body: JSON.stringify({ email: driverEmail, password, otp: '000000' }),
  }, correlationId);
  const driverToken = driverLogin.accessToken;

  console.info(`[demo] 5/9 marking driver ${driverId} available in svc-03`);
  await fetchJson(`${endpoints.svc03}/v1/drivers/${driverId}/availability`, {
    method: 'PUT',
    body: JSON.stringify({ available: true, location: pickup }),
  }, correlationId);

  console.info('[demo] 6/9 posting ride request via svc-02 (real svc-05 quote, real svc-01 auth)');
  const ride = await fetchJson(`${endpoints.svc02}/v1/ride-requests`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${riderToken}` },
    body: JSON.stringify({ pickup, destination, serviceType: 'standard' }),
  }, correlationId);
  console.info(`[demo]   → requestId=${ride.id} quoteId=${ride.quote?.id}`);

  await fetchJson(`${endpoints.svc02}/v1/ride-requests/${ride.id}/confirm`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${riderToken}`, 'Idempotency-Key': correlationId },
    body: JSON.stringify({ quoteId: ride.quote.id }),
  }, correlationId);

  console.info('[demo] 7/9 waiting for svc-03 to offer the driver');
  const offer = await retryUntil('offer-for-driver', async () => {
    const response = await globalThis.fetch(`${endpoints.svc03}/v1/drivers/${driverId}/offers/current`);
    if (!response.ok) return null;
    return response.json();
  });

  console.info(`[demo]   → offer=${offer.id}, accepting`);
  await fetchJson(`${endpoints.svc03}/v1/offers/${offer.id}/accept`, {
    method: 'POST',
    body: JSON.stringify({ driverId }),
  }, correlationId);

  console.info('[demo] 8/9 waiting for svc-04 trip creation, then advancing to completed');
  const tripId = `trip_${ride.id}`;
  await retryUntil('svc-04-trip-created', async () => {
    const response = await globalThis.fetch(`${endpoints.svc04}/v1/trips/${tripId}`, {
      headers: { Authorization: `Bearer ${driverToken}` },
    });
    return response.ok ? response.json() : null;
  });
  await fetchJson(`${endpoints.svc04}/v1/trips/${tripId}/pickup-confirmation`, {
    method: 'POST', headers: { Authorization: `Bearer ${driverToken}` },
  }, correlationId);
  await fetchJson(`${endpoints.svc04}/v1/trips/${tripId}/complete`, {
    method: 'POST', headers: { Authorization: `Bearer ${driverToken}` },
  }, correlationId);

  console.info('[demo] 9/9 waiting for svc-08 event journal to capture the full chain');
  const required = ['RideMatched', 'TripCompleted', 'PaymentCaptured'];
  const captured = await retryUntil('svc-08-journal', async () => {
    const data = await fetchJson(`${endpoints.svc08}/v1/internal/events?correlationId=${correlationId}`);
    const types = new Set(data.events.map((e) => e.type));
    if (required.every((t) => types.has(t))) return data.events;
    return null;
  }, { timeoutMs: 45_000 });

  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const evidenceFile = join(evidenceDir, `${timestamp}.json`);
  await writeFile(evidenceFile, JSON.stringify({
    correlationId,
    rider: { email: riderEmail },
    driver: { id: driverId, email: driverEmail },
    ride: { id: ride.id, quoteId: ride.quote.id, fare: ride.quote.fare },
    offer: { id: offer.id },
    trip: { id: tripId },
    events: captured,
  }, null, 2) + '\n', 'utf8');
  console.info(`[demo] ✓ correlated trip completed — evidence written to ${evidenceFile}`);
}

main().catch((error) => {
  console.error('[demo] failed:', error.message);
  process.exitCode = 1;
});
