/**
 * E2E test helpers: service clients, fixtures, polling, log collection.
 */
import console from 'node:console';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';

export const SERVICES = {
  svc01: process.env.E2E_SVC_01_URL ?? 'http://127.0.0.1:3001',
  svc02: process.env.E2E_SVC_02_URL ?? 'http://127.0.0.1:3002',
  svc03: process.env.E2E_SVC_03_URL ?? 'http://127.0.0.1:3003',
  svc04: process.env.E2E_SVC_04_URL ?? 'http://127.0.0.1:3004',
  svc05: process.env.E2E_SVC_05_URL ?? 'http://127.0.0.1:3005',
  svc06: process.env.E2E_SVC_06_URL ?? 'http://127.0.0.1:3006',
  svc07: process.env.E2E_SVC_07_URL ?? 'http://127.0.0.1:3007',
  svc08: process.env.E2E_SVC_08_URL ?? 'http://127.0.0.1:3008',
};

export const LOCATIONS = {
  pickup: { latitude: 4.6097, longitude: -74.0817 },
  destination: { latitude: 4.65, longitude: -74.08 },
};

export async function fetchJson(url, init = {}, correlationId) {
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
    const error = new Error(`${init.method ?? 'GET'} ${url} → ${response.status}`);
    error.status = response.status;
    error.body = body;
    throw error;
  }
  return body;
}

export async function retryUntil(label, fn, { timeoutMs = 30_000, intervalMs = 500, logger } = {}) {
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
  if (logger) logger.error?.(`[e2e] ${label} timeout after ${timeoutMs}ms`, lastError?.message);
  throw new Error(`${label} did not resolve within ${timeoutMs}ms: ${lastError?.message ?? 'no value'}`);
}

export async function waitForHealthy(services = SERVICES, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs;
  const pending = new Set(Object.keys(services));
  while (Date.now() < deadline && pending.size > 0) {
    await Promise.all([...pending].map(async (name) => {
      try {
        const response = await globalThis.fetch(`${services[name]}/health/ready`);
        if (response.ok) pending.delete(name);
      } catch {
        // retry
      }
    }));
    if (pending.size > 0) await sleep(1000);
  }
  if (pending.size > 0) {
    throw new Error(`Services not healthy within ${timeoutMs}ms: ${[...pending].join(', ')}`);
  }
}

export async function collectEventJournal(correlationId) {
  try {
    const data = await fetchJson(`${SERVICES.svc08}/v1/internal/events?correlationId=${correlationId}`);
    return data.events ?? [];
  } catch {
    return [];
  }
}

export function newCorrelationId() {
  return `e2e-${randomUUID()}`;
}

export class E2EScenarioLogger {
  constructor(scenarioName, correlationId) {
    this.scenarioName = scenarioName;
    this.correlationId = correlationId;
    this.steps = [];
  }

  step(message, data) {
    const entry = {
      timestamp: new Date().toISOString(),
      step: message,
      ...(data ? { data } : {}),
    };
    this.steps.push(entry);
    console.info(`[e2e:${this.scenarioName}] ${message}`, data ?? '');
  }

  error(message, error) {
    const entry = {
      timestamp: new Date().toISOString(),
      level: 'error',
      message,
      error: error?.message ?? String(error),
    };
    this.steps.push(entry);
    console.error(`[e2e:${this.scenarioName}] ERROR: ${message}`, error);
  }

  async finalize() {
    this.steps.push({
      timestamp: new Date().toISOString(),
      event: 'collecting-journal',
    });
    const events = await collectEventJournal(this.correlationId);
    return {
      scenario: this.scenarioName,
      correlationId: this.correlationId,
      steps: this.steps,
      events,
    };
  }
}
