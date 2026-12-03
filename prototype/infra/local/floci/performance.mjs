import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { performance } from 'node:perf_hooks';

const endpoints = JSON.parse(process.env.FLOCI_DEMO_SERVICES);
const loginResponse = await fetch(`${endpoints['01']}/v1/auth/login`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ email: process.env.FLOCI_PERF_RIDER, password: process.env.FLOCI_PERF_PASSWORD, otp: '000000' }),
  signal: AbortSignal.timeout(5000),
});
assert.equal(loginResponse.status, 200);
const { accessToken } = await loginResponse.json();
assert.ok(accessToken);
const headers = { Authorization: `Bearer ${accessToken}` };
const { sub: riderId } = JSON.parse(Buffer.from(accessToken.split('.')[1], 'base64url'));
const estimate = new URL('/v1/estimates', endpoints['05']);
for (const [key, value] of Object.entries({
  pickupLat: 4.6097, pickupLng: -74.0817, destinationLat: 4.65, destinationLng: -74.08, serviceType: 'standard',
})) estimate.searchParams.set(key, value);

function percentile(sorted, fraction) {
  return sorted.length ? Number(sorted[Math.ceil(sorted.length * fraction) - 1].toFixed(2)) : null;
}

async function request(url, options) {
  const start = performance.now();
  try {
    const response = await fetch(url, { ...options, signal: AbortSignal.timeout(10000) });
    await response.arrayBuffer();
    return { status: String(response.status), milliseconds: performance.now() - start };
  } catch (error) {
    return { status: error.name, milliseconds: performance.now() - start };
  }
}

const results = [];
for (const [operation, url, options] of [
  ['pricing-estimate', estimate, {}],
  ['ride-lookup', `${endpoints['02']}/v1/ride-requests/${process.env.FLOCI_PERF_RIDE}`, { headers }],
  ['notification-history', `${endpoints['08']}/v1/users/${riderId}/notifications?limit=10`, { headers }],
]) {
  const warmup = [];
  for (let i = 0; i < 20; i++) warmup.push(await request(url, options));
  assert.ok(warmup.every(({ status }) => status === '200'), `Warm-up failed for ${operation}: ${warmup.map(({ status }) => status).join(',')}`);
  for (const concurrency of [1, 5, 15]) {
    const requests = 150;
    let next = 0;
    const samples = [];
    const start = performance.now();
    await Promise.all(Array.from({ length: concurrency }, async () => {
      while (next++ < requests) samples.push(await request(url, options));
    }));
    const seconds = (performance.now() - start) / 1000;
    const successful = samples.filter(({ status }) => status === '200').map(({ milliseconds }) => milliseconds).sort((a, b) => a - b);
    const statuses = {};
    for (const { status } of samples) statuses[status] = (statuses[status] ?? 0) + 1;
    results.push({
      operation, concurrency, requests, successful: successful.length, statuses,
      elapsedSeconds: Number(seconds.toFixed(3)),
      successfulRequestsPerSecond: Number((successful.length / seconds).toFixed(1)),
      p50Ms: percentile(successful, 0.5), p95Ms: percentile(successful, 0.95), p99Ms: percentile(successful, 0.99),
    });
  }
}
console.log(JSON.stringify({ timestampUtc: new Date().toISOString(), runtime: process.version, warmupRequestsPerOperation: 20, results }, null, 2));
if (results.some(({ requests, successful }) => requests !== successful)) process.exitCode = 1;
