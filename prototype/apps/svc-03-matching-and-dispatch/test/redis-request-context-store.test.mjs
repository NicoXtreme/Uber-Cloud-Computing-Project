import assert from 'node:assert/strict';
import test from 'node:test';
import { RedisRequestContextStore } from '../dist/infrastructure/redis-request-context-store.js';

function makeClient() {
  const store = new Map();
  const ttls = new Map();
  return {
    store, ttls,
    async set(key, value, options) {
      store.set(key, value);
      if (options?.EX) ttls.set(key, options.EX);
      return 'OK';
    },
    async get(key) { return store.get(key) ?? null; },
  };
}

test('put/get round-trips a context record with TTL', async () => {
  const client = makeClient();
  const contextStore = new RedisRequestContextStore(client);
  await contextStore.put('ride-1', {
    riderId: 'rider-1', correlationId: 'corr-1', causationId: 'evt-1', quoteId: 'q-1',
  }, 900);
  const context = await contextStore.get('ride-1');
  assert.deepEqual(context, { riderId: 'rider-1', correlationId: 'corr-1', causationId: 'evt-1', quoteId: 'q-1' });
  assert.equal(client.ttls.get('dispatch:request:ride-1:context'), 900);
});

test('put omits optional fields when absent', async () => {
  const client = makeClient();
  const contextStore = new RedisRequestContextStore(client);
  await contextStore.put('ride-2', { riderId: 'rider-2', correlationId: 'corr-2' }, 300);
  assert.deepEqual(await contextStore.get('ride-2'), { riderId: 'rider-2', correlationId: 'corr-2' });
});

test('get returns null when key is missing', async () => {
  const client = makeClient();
  const contextStore = new RedisRequestContextStore(client);
  assert.equal(await contextStore.get('nope'), null);
});

test('get returns null for malformed records', async () => {
  const client = makeClient();
  client.store.set('dispatch:request:bad:context', '{"riderId":1}');
  const contextStore = new RedisRequestContextStore(client);
  assert.equal(await contextStore.get('bad'), null);
});

test('put rejects non-positive TTLs', async () => {
  const contextStore = new RedisRequestContextStore(makeClient());
  await assert.rejects(() => contextStore.put('x', { riderId: 'a', correlationId: 'b' }, 0), /positive integer/);
  await assert.rejects(() => contextStore.put('x', { riderId: 'a', correlationId: 'b' }, 1.5), /positive integer/);
});
