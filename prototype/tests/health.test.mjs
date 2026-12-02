import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readdir } from 'node:fs/promises';
import test from 'node:test';
import { URL } from 'node:url';

const appsUrl = new URL('../apps/', import.meta.url);
const entries = await readdir(appsUrl, { withFileTypes: true });

for (const entry of entries.filter((entry) => entry.isDirectory())) {
  test(`${entry.name} serves both health endpoints`, async (t) => {
    const service = entry.name.slice(0, 6);
    const appUrl = new URL(`${entry.name}/dist/app.js`, appsUrl);
    const { default: { app, createApp } } = await import(appUrl.href);
    const isAccount = service === 'svc-01';
    const isRideRequest = service === 'svc-02';
    const isNotification = service === 'svc-08';
    let dependencyReady = true;
    const checkReadiness = async () => {
      if (!dependencyReady) throw new Error('Simulated storage failure');
      return true;
    };
    let healthApp = app;
    if (isAccount) healthApp = createApp({
      users: {}, checkReadiness,
      tokens: { secret: 'x'.repeat(32), issuer: 'test', accessTtlSeconds: 60, refreshTtlSeconds: 60 },
    });
    if (isRideRequest) healthApp = createApp({ repository: {}, checkReadiness });
    if (isNotification) healthApp = createApp(checkReadiness);
    const server = healthApp.listen(0, '127.0.0.1');
    t.after(() => new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    }));
    await once(server, 'listening');

    const origin = `http://127.0.0.1:${server.address().port}`;
    for (const path of ['/health/live', '/health/ready']) {
      const response = await globalThis.fetch(new URL(path, origin));
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { service, status: 'ok' });
    }
    if (isAccount || isRideRequest || isNotification) {
      dependencyReady = false;
      const ready = await globalThis.fetch(new URL('/health/ready', origin));
      assert.equal(ready.status, 503);
      assert.deepEqual(await ready.json(), { service, status: 'unavailable' });
      const live = await globalThis.fetch(new URL('/health/live', origin));
      assert.equal(live.status, 200);
    }
  });
}
