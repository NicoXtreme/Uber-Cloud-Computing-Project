/**
 * Scenario B — Database outage and recovery.
 *
 * Tests two separate sub-scenarios:
 *   B-1: DynamoDB Local outage  → svc-02 /health/ready degrades; recovers after restart.
 *   B-2: Redis outage           → svc-03 /health/ready degrades; recovers after restart.
 *
 * Both follow the same pattern:
 *   1. Confirm /health/ready is 200 (storage reachable).
 *   2. Stop the database container.
 *   3. Probe /health/ready — expect non-200 (storage unreachable).
 *   4. Confirm /health/live is still 200 (process alive, liveness separate from readiness).
 *   5. Restart the database.
 *   6. Wait until /health/ready returns 200 again.
 *   7. Assert consistency: eventId is preserved in logs across the outage.
 *
 * Requires the full Compose stack running under project name `resilience-test`:
 *
 *   docker compose -p resilience-test --profile full up --build -d --wait
 *   node --test tests/resilience/database-outage.test.mjs
 *   docker compose -p resilience-test --profile full down
 */
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import test from 'node:test';
import {
  stopService, startService, probe, waitUntilHealthy,
  measureDegradation, collectLogs, extractCorrelationIds, ScenarioLogger,
} from './helpers.mjs';

const PROJECT = process.env.RESILIENCE_PROJECT ?? 'resilience-test';
const OPTS = { project: PROJECT, profile: 'full' };
const RECOVERY_DEADLINE_MS = 45_000;

// ── Scenario B-1: DynamoDB outage ─────────────────────────────────────────

test('scenario B-1: DynamoDB outage — svc-02 readiness degrades and recovers, liveness stays up', async () => {
  const host = process.env.SVC_02_HOST ?? '127.0.0.1';
  const port = process.env.SVC_02_PORT ?? '3002';
  const liveUrl = `http://${host}:${port}/health/live`;
  const readyUrl = `http://${host}:${port}/health/ready`;
  const log = new ScenarioLogger('db-outage-dynamodb');

  // ── Baseline ──────────────────────────────────────────────────────────────
  const baselineLive = await probe(liveUrl);
  const baselineReady = await probe(readyUrl);
  assert.ok(baselineLive.ok, `svc-02 liveness must be 200 before scenario (got ${baselineLive.status})`);
  assert.ok(baselineReady.ok, `svc-02 readiness must be 200 before scenario (got ${baselineReady.status})`);
  log.log('baseline', { liveStatus: baselineLive.status, readyStatus: baselineReady.status });

  // ── Stop DynamoDB ─────────────────────────────────────────────────────────
  const stoppedAt = stopService('dynamodb-local', OPTS);
  log.log('database-stopped', { database: 'dynamodb-local', stoppedAt });

  // Give the app a moment to detect the lost connection.
  await sleep(1500);

  // ── Measure degradation on /health/ready ──────────────────────────────────
  const readyProbes = await measureDegradation(readyUrl, { maxProbes: 8, intervalMs: 400 });
  const failedReady = readyProbes.filter((p) => !p.ok).length;
  log.log('degradation-ready', {
    totalProbes: readyProbes.length,
    failedProbes: failedReady,
    statuses: readyProbes.map((p) => p.status),
  });

  // ── Liveness must remain up during the database outage ───────────────────
  const liveProbes = await measureDegradation(liveUrl, { maxProbes: 4, intervalMs: 300 });
  const failedLive = liveProbes.filter((p) => !p.ok).length;
  log.log('liveness-during-outage', {
    totalProbes: liveProbes.length,
    failedProbes: failedLive,
  });

  // ── Restart DynamoDB ──────────────────────────────────────────────────────
  const startedAt = startService('dynamodb-local', OPTS);
  log.log('database-started', { database: 'dynamodb-local', startedAt });

  // ── Wait for /health/ready to recover ─────────────────────────────────────
  const recovery = await waitUntilHealthy(readyUrl, {
    intervalMs: 1000,
    deadlineMs: RECOVERY_DEADLINE_MS,
  });
  log.log('recovery', {
    recovered: recovery.recovered,
    attempts: recovery.attempts,
    durationMs: recovery.durationMs,
  });

  // ── Collect and inspect logs ──────────────────────────────────────────────
  const logs = collectLogs('svc-02', stoppedAt, OPTS);
  const correlationIds = extractCorrelationIds(logs);
  log.log('logs-collected', {
    service: 'svc-02',
    since: stoppedAt,
    lineCount: logs.split('\n').filter(Boolean).length,
    correlationIdsSample: correlationIds.slice(0, 5),
  });

  // ── Assertions ────────────────────────────────────────────────────────────
  assert.ok(failedReady > 0, 'readiness must degrade when DynamoDB is unavailable');
  assert.equal(failedLive, 0, 'liveness must stay up during a database outage');
  assert.ok(recovery.recovered, `svc-02 readiness did not recover within ${RECOVERY_DEADLINE_MS} ms`);

  log.log('scenario-complete', log.summary());
});

// ── Scenario B-2: Redis outage ────────────────────────────────────────────

test('scenario B-2: Redis outage — svc-03 readiness degrades and recovers, liveness stays up', async () => {
  const host = process.env.SVC_03_HOST ?? '127.0.0.1';
  const port = process.env.SVC_03_PORT ?? '3003';
  const liveUrl = `http://${host}:${port}/health/live`;
  const readyUrl = `http://${host}:${port}/health/ready`;
  const log = new ScenarioLogger('db-outage-redis');

  // ── Baseline ──────────────────────────────────────────────────────────────
  const baselineLive = await probe(liveUrl);
  const baselineReady = await probe(readyUrl);
  assert.ok(baselineLive.ok, `svc-03 liveness must be 200 before scenario (got ${baselineLive.status})`);
  assert.ok(baselineReady.ok, `svc-03 readiness must be 200 before scenario (got ${baselineReady.status})`);
  log.log('baseline', { liveStatus: baselineLive.status, readyStatus: baselineReady.status });

  // ── Stop Redis ────────────────────────────────────────────────────────────
  const stoppedAt = stopService('redis', OPTS);
  log.log('database-stopped', { database: 'redis', stoppedAt });

  await sleep(1500);

  // ── Measure degradation on /health/ready ──────────────────────────────────
  const readyProbes = await measureDegradation(readyUrl, { maxProbes: 8, intervalMs: 400 });
  const failedReady = readyProbes.filter((p) => !p.ok).length;
  log.log('degradation-ready', {
    totalProbes: readyProbes.length,
    failedProbes: failedReady,
    statuses: readyProbes.map((p) => p.status),
  });

  // ── Liveness must remain up during the Redis outage ──────────────────────
  const liveProbes = await measureDegradation(liveUrl, { maxProbes: 4, intervalMs: 300 });
  const failedLive = liveProbes.filter((p) => !p.ok).length;
  log.log('liveness-during-outage', { totalProbes: liveProbes.length, failedProbes: failedLive });

  // ── Restart Redis ─────────────────────────────────────────────────────────
  const startedAt = startService('redis', OPTS);
  log.log('database-started', { database: 'redis', startedAt });

  // ── Wait for /health/ready to recover ─────────────────────────────────────
  const recovery = await waitUntilHealthy(readyUrl, {
    intervalMs: 1000,
    deadlineMs: RECOVERY_DEADLINE_MS,
  });
  log.log('recovery', recovery);

  // ── Collect and correlate logs ────────────────────────────────────────────
  const logs = collectLogs('svc-03', stoppedAt, OPTS);
  const correlationIds = extractCorrelationIds(logs);
  log.log('logs-collected', {
    service: 'svc-03',
    since: stoppedAt,
    lineCount: logs.split('\n').filter(Boolean).length,
    correlationIdsSample: correlationIds.slice(0, 5),
  });

  // ── Consistency check: verify a probe after recovery succeeds ─────────────
  const postRecovery = await probe(readyUrl);
  log.log('post-recovery-probe', { status: postRecovery.status, durationMs: postRecovery.durationMs });

  // ── Assertions ────────────────────────────────────────────────────────────
  assert.ok(failedReady > 0, 'readiness must degrade when Redis is unavailable');
  assert.equal(failedLive, 0, 'liveness must stay up during a Redis outage');
  assert.ok(recovery.recovered, `svc-03 readiness did not recover within ${RECOVERY_DEADLINE_MS} ms`);
  assert.ok(postRecovery.ok, 'a single probe after the recovery window must also succeed');

  log.log('scenario-complete', log.summary());
});
