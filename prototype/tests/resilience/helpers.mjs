/**
 * Shared helpers for resilience scenarios.
 *
 * All helpers are pure Node.js — no extra dependencies.
 * Docker Compose commands are run as child processes via node:child_process.
 */
import { execSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';

// ---------------------------------------------------------------------------
// Compose helpers
// ---------------------------------------------------------------------------

/**
 * Run a docker compose command synchronously and return stdout as a string.
 * Throws if the command exits non-zero.
 */
export function compose(args, { project = 'resilience-test', profile = 'full', silent = false } = {}) {
  const cmd = `docker compose -p ${project} --profile ${profile} ${args}`;
  if (!silent) process.stdout.write(`[compose] ${cmd}\n`);
  return execSync(cmd, {
    cwd: new URL('../../', import.meta.url).pathname.replace(/\/$/, '').replace(/^\/([A-Za-z]:)/, '$1'),
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

/**
 * Stop a named service (pauses its container).
 * Returns the ISO timestamp of when the stop was issued.
 */
export function stopService(service, opts) {
  const stoppedAt = new Date().toISOString();
  compose(`stop ${service}`, opts);
  return stoppedAt;
}

/**
 * Start a named service back up.
 * Returns the ISO timestamp when the start command was issued.
 */
export function startService(service, opts) {
  const startedAt = new Date().toISOString();
  compose(`start ${service}`, opts);
  return startedAt;
}

// ---------------------------------------------------------------------------
// HTTP probe helpers
// ---------------------------------------------------------------------------

const DEFAULT_TIMEOUT_MS = 2000;

/**
 * Probe a URL once. Returns { ok, status, durationMs, error }.
 */
export async function probe(url, { timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  const start = Date.now();
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    return { ok: res.ok, status: res.status, durationMs: Date.now() - start, error: null };
  } catch (err) {
    return { ok: false, status: null, durationMs: Date.now() - start, error: err.message };
  }
}

/**
 * Poll a URL until it responds ok or the deadline is reached.
 * Returns { recovered: boolean, attempts: number, durationMs: number, lastStatus }.
 */
export async function waitUntilHealthy(url, { intervalMs = 500, deadlineMs = 30_000, timeoutMs = 2000 } = {}) {
  const start = Date.now();
  let attempts = 0;
  let lastStatus = null;
  while (Date.now() - start < deadlineMs) {
    attempts++;
    const result = await probe(url, { timeoutMs });
    lastStatus = result.status;
    if (result.ok) {
      return { recovered: true, attempts, durationMs: Date.now() - start, lastStatus };
    }
    await sleep(intervalMs);
  }
  return { recovered: false, attempts, durationMs: Date.now() - start, lastStatus };
}

/**
 * Measure how many consecutive requests fail after a disruption.
 * Sends `maxProbes` requests at `intervalMs` apart. Returns all probe results.
 */
export async function measureDegradation(url, { maxProbes = 20, intervalMs = 300, timeoutMs = 2000 } = {}) {
  const results = [];
  for (let i = 0; i < maxProbes; i++) {
    results.push(await probe(url, { timeoutMs }));
    if (i < maxProbes - 1) await sleep(intervalMs);
  }
  return results;
}

// ---------------------------------------------------------------------------
// Log helpers
// ---------------------------------------------------------------------------

/**
 * Collect logs from a Compose service since a given timestamp.
 * Returns the raw log string.
 */
export function collectLogs(service, since, opts) {
  try {
    return compose(`logs --no-log-prefix --since ${since} ${service}`, { ...opts, silent: true });
  } catch {
    return '';
  }
}

/**
 * Extract correlation IDs from a log string (looks for X-Correlation-ID or correlationId patterns).
 */
export function extractCorrelationIds(logs) {
  const pattern = /(?:correlationId|X-Correlation-ID)[":= ]+([A-Za-z0-9._-]{1,64})/g;
  const ids = new Set();
  let match;
  while ((match = pattern.exec(logs)) !== null) ids.add(match[1]);
  return [...ids];
}

// ---------------------------------------------------------------------------
// Scenario logger
// ---------------------------------------------------------------------------

/**
 * Lightweight structured logger that writes to stdout in a consistent format.
 * Each entry is a JSON line prefixed with [resilience].
 */
export class ScenarioLogger {
  constructor(scenario) {
    this.scenario = scenario;
    this.entries = [];
  }

  log(event, data = {}) {
    const entry = { scenario: this.scenario, event, timestamp: new Date().toISOString(), ...data };
    this.entries.push(entry);
    process.stdout.write(`[resilience] ${JSON.stringify(entry)}\n`);
    return entry;
  }

  summary() {
    return { scenario: this.scenario, totalEvents: this.entries.length, entries: this.entries };
  }
}
