import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { randomUUID } from 'node:crypto';
import { request } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';

const services = JSON.parse(process.env.FLOCI_DEMO_SERVICES);
const trace = `demo-${randomUUID()}`;

function call(service, method, path, { token, body, idempotencyKey, expected = [200, 201, 204] } = {}) {
  const gateway = service === 'gateway';
  const url = new URL(path, gateway ? 'http://floci:4566' : services[service]);
  const payload = body === undefined ? undefined : JSON.stringify(body);
  const headers = {
    'X-Correlation-ID': trace,
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
    ...(payload === undefined ? {} : { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) }),
    ...(gateway ? { Host: `${process.env.FLOCI_DEMO_API_ID}.execute-api.us-east-1.amazonaws.com` } : {}),
  };
  return new Promise((resolve, reject) => {
    const outgoing = request(url, { method, headers }, async (incoming) => {
      try {
        const chunks = [];
        for await (const chunk of incoming) chunks.push(chunk);
        const contents = Buffer.concat(chunks).toString('utf8');
        const result = contents ? JSON.parse(contents) : null;
        console.log(`${service} ${method} ${path} -> ${incoming.statusCode}`);
        if (!expected.includes(incoming.statusCode)) {
          throw new Error(`Unexpected HTTP ${incoming.statusCode}: ${result?.error?.code ?? result?.message ?? 'request failed'}`);
        }
        resolve({ status: incoming.statusCode, correlationId: incoming.headers['x-correlation-id'], body: result });
      } catch (error) {
        reject(error);
      }
    });
    outgoing.setTimeout(5000, () => outgoing.destroy(new Error('HTTP request timed out')));
    outgoing.on('error', reject);
    outgoing.end(payload);
  });
}

async function until(check, description) {
  for (let attempt = 0; attempt < 30; attempt++) {
    const result = await check();
    if (result) return result;
    await delay(1000);
  }
  throw new Error(`Timed out waiting for ${description}`);
}

async function seedDriver(input) {
  const { seedApprovedDriver } = await import('../../../tools/demo/seed-accounts.mjs');
  return seedApprovedDriver(input);
}

globalThis.demo = { assert, call, trace, until, seedDriver };
