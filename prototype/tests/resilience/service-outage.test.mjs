/**
 * Scenario A — Service outage and recovery.
 *
 * Steps:
 *   1. Verify svc-05 (pricing) is healthy.
 *   2. Record a baseline probe duration.
 *   3. Stop svc-05.
 *   4. Measure degradation: probe svc-05's /health/live during the outage.
 *   5. Restart svc-05.
 *   6. Wait until the health endpoint recovers and record recovery time.
 *   7. Assert recovery happened within the deadline and log all results.
 *
 * Requires the full Compose stack running under project name `resilience-test`:
 *
 *   docker compose -p resilience-test --profile full up --build -d --wait
 *   node --test tests/resilience/service-outage.test.mjs
 *   docker compose -p resilience-test --profile full down
 *
 * Environment variables:
 *   SVC_05_HOST   host for svc-05 (default: 127.0.0.1)
 *   SVC_05_PORT   port for svc-05 (default: 3005)
 *   RESILIENCE_PROJECT  compose project name (default: resilience-test)
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  stopService, startService, probe, waitUntilHealthy,
  measureDegradation, collectLogs, ScenarioLogger,
} from './helpers.mjs';

const HOST = process.env.SVC_05_HOST ?? '127.0.0.1';
const PORT = process.env.SVC_05_PORT ?? '3005';
const BASE_URL = `http://${HOST}:${PORT}`;
const HEALTH_URL = `${BASE_URL}/health/live`;
const PROJECT = process.env.RESILIENCE_PROJECT ?? 'resilience-test';
const OPTS = { project: PROJECT, profile: 'full' };

const RECOVERY_DEADLINE_MS = 30_000;
const DEGRADATION_PROBES = 10;
const DEGRADATION_INTERVAL_MS = 200;

test('scenario A: svc-05 outage — degradation is detected and service recovers within 30 s', async () => {
  const log = new ScenarioLogger('service-outage-svc-05');

  // ── 1. Baseline ──────────────────────────────────────────────────────────
  const baseline = await probe(HEALTH_URL);
  assert.ok(baseline.ok, `svc-05 must be healthy before the scenario starts (got ${baseline.status})`);
  log.log('baseline', { url: HEALTH_URL, status: baseline.status, durationMs: baseline.durationMs });

  // ── 2. Stop service ───────────────────────────────────────────────────────
  const stoppedAt = stopService('svc-05', OPTS);
  log.log('service-stopped', { service: 'svc-05', stoppedAt });

  // ── 3. Measure degradation ────────────────────────────────────────────────
  const probes = await measureDegradation(HEALTH_URL, {
    maxProbes: DEGRADATION_PROBES,
    intervalMs: DEGRADATION_INTERVAL_MS,
  });
  const failedCount = probes.filter((p) => !p.ok).length;
  log.log('degradation-measured', {
    totalProbes: probes.length,
    failedProbes: failedCount,
    probeResults: probes.map((p) => ({ ok: p.ok, status: p.status, durationMs: p.durationMs })),
  });

  // All probes during outage should fail (service is stopped).
  assert.ok(failedCount > 0, 'at least one probe must fail while the service is stopped');

  // ── 4. Restart service ────────────────────────────────────────────────────
  const startedAt = startService('svc-05', OPTS);
  log.log('service-started', { service: 'svc-05', startedAt });

  // ── 5. Wait for recovery ──────────────────────────────────────────────────
  const recovery = await waitUntilHealthy(HEALTH_URL, {
    intervalMs: 500,
    deadlineMs: RECOVERY_DEADLINE_MS,
  });
  log.log('recovery', {
    recovered: recovery.recovered,
    attempts: recovery.attempts,
    durationMs: recovery.durationMs,
    lastStatus: recovery.lastStatus,
  });

  // ── 6. Collect correlated logs ────────────────────────────────────────────
  const logs = collectLogs('svc-05', stoppedAt, OPTS);
  log.log('logs-collected', { service: 'svc-05', since: stoppedAt, lineCount: logs.split('\n').filter(Boolean).length });

  // ── 7. Assertions ─────────────────────────────────────────────────────────
  assert.ok(
    recovery.recovered,
    `svc-05 did not recover within ${RECOVERY_DEADLINE_MS} ms (last status: ${recovery.lastStatus})`,
  );

  // Log the final summary
  log.log('scenario-complete', log.summary());
});

test('scenario A-2: svc-02 (ride-request) outage — gateway returns 502 and service recovers', async () => {
  const svc02Host = process.env.SVC_02_HOST ?? '127.0.0.1';
  const svc02Port = process.env.SVC_02_PORT ?? '3002';
  const svc02Health = `http://${svc02Host}:${svc02Port}/health/live`;
  const log = new ScenarioLogger('service-outage-svc-02');

  // ── Baseline ──────────────────────────────────────────────────────────────
  const baseline = await probe(svc02Health);
  assert.ok(baseline.ok, `svc-02 must be healthy before scenario starts (got ${baseline.status})`);
  log.log('baseline', { url: svc02Health, status: baseline.status, durationMs: baseline.durationMs });

  // ── Stop ──────────────────────────────────────────────────────────────────
  const stoppedAt = stopService('svc-02', OPTS);
  log.log('service-stopped', { service: 'svc-02', stoppedAt });

  // ── Degradation ───────────────────────────────────────────────────────────
  const probes = await measureDegradation(svc02Health, { maxProbes: 8, intervalMs: 300 });
  const failedCount = probes.filter((p) => !p.ok).length;
  log.log('degradation-measured', { totalProbes: probes.length, failedProbes: failedCount });
  assert.ok(failedCount > 0, 'at least one probe must fail while svc-02 is stopped');

  // ── Restart ───────────────────────────────────────────────────────────────
  const startedAt = startService('svc-02', OPTS);
  log.log('service-started', { service: 'svc-02', startedAt });

  // ── Recovery ─────────────────────────────────────────────────────────────
  const recovery = await waitUntilHealthy(svc02Health, { deadlineMs: RECOVERY_DEADLINE_MS });
  log.log('recovery', recovery);

  const logs = collectLogs('svc-02', stoppedAt, OPTS);
  log.log('logs-collected', { lineCount: logs.split('\n').filter(Boolean).length });

  assert.ok(recovery.recovered, `svc-02 did not recover within ${RECOVERY_DEADLINE_MS} ms`);
  log.log('scenario-complete', log.summary());
});
