import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:net';
import process from 'node:process';
import test from 'node:test';
import { fileURLToPath, URL } from 'node:url';
import { promisify } from 'node:util';
import { DeleteCommand } from '@aws-sdk/lib-dynamodb';
import { loadContract, validatePayload } from '../../../packages/contracts/scripts/openapi.mjs';
import { app, createApp } from '../dist/app.js';
import { deliverNotification } from '../dist/application/deliver-notification.js';
import { SimulatedDeliveryProvider } from '../dist/infrastructure/simulated-delivery-provider.js';
import { defaultPreferences } from '../dist/domain/notifications.js';
import { createNotificationDocumentClient, notificationTable } from '../dist/infrastructure/dynamodb.js';
import { DynamoDbMessageLogRepository } from '../dist/infrastructure/message-log-repository.js';
import { DynamoDbNotificationPreferencesRepository } from '../dist/infrastructure/notification-preferences-repository.js';
import { createdAt, deliveredAt, emailOnly, notificationInput } from '../test-support/fixtures.mjs';

const worker = fileURLToPath(new URL('./notification-process.mjs', import.meta.url));
const run = promisify(execFile);
const hasCode = (code) => (error) => error.code === code;

function setup(t) {
  const suffix = randomUUID();
  const owner = { recipientId: `own-${suffix}` };
  const other = { recipientId: `other-${suffix}` };
  const client = createNotificationDocumentClient();
  const keys = [`preferences#${owner.recipientId}`, `preferences#${other.recipientId}`];
  t.after(async () => {
    try {
      await Promise.all(keys.map((notification_id) => client.send(new DeleteCommand({
        TableName: notificationTable, Key: { notification_id },
      }))));
    } finally {
      client.destroy();
    }
  });

  function id(name) {
    const key = `message-${suffix}-${name}`;
    keys.push(key);
    return key;
  }
  return {
    owner, other, id,
    logs: new DynamoDbMessageLogRepository(client),
    preferences: new DynamoDbNotificationPreferencesRepository(client),
  };
}

test('a second SVC-08 process reads the log and preferences after the writer exits', { timeout: 15000 }, async (t) => {
  const { owner, id } = setup(t);
  const messageId = id('restart');
  const written = JSON.parse((await run(process.execPath, [worker, 'create', owner.recipientId, messageId], { timeout: 6000 })).stdout);
  const read = JSON.parse((await run(process.execPath, [worker, 'read', owner.recipientId, messageId], { timeout: 6000 })).stdout);
  assert.deepEqual(read, written);
  assert.deepEqual(read[0], {
    ...notificationInput(messageId), recipientId: owner.recipientId, status: 'pending',
    createdAt, updatedAt: createdAt, attemptCount: 0, revision: 0,
  });
  assert.deepEqual(read[1], { ...emailOnly, userId: owner.recipientId, revision: 0, updatedAt: createdAt });
});

test('history paginates only the scoped recipient with stable timestamp ties', async (t) => {
  const { owner, other, id, logs, preferences } = setup(t);
  const [first, second, third, foreign] = ['a', 'b', 'c', 'other'].map(id);
  await logs.create(owner, notificationInput(first), new Date(createdAt));
  for (const key of [second, third]) await logs.create(owner, notificationInput(key), new Date(deliveredAt));
  await logs.create(other, notificationInput(foreign), new Date(deliveredAt));
  await preferences.save(owner, emailOnly, null);

  const page = await logs.list(owner, { limit: 2 });
  assert.deepEqual(page.items.map((item) => item.id), [third, second]);
  assert.ok(page.nextCursor);
  await assert.rejects(logs.list(other, { cursor: page.nextCursor }), hasCode('invalid'));
  const last = await logs.list(owner, { limit: 2, cursor: page.nextCursor });
  assert.deepEqual(last.items.map((item) => item.id), [first]);
  assert.equal(last.nextCursor, null);
  assert.deepEqual((await logs.list(other)).items.map((item) => item.id), [foreign]);
  await assert.rejects(logs.list(owner, { cursor: 'invalid' }), hasCode('invalid'));
  for (const limit of [0, 101, 1.5]) await assert.rejects(logs.list(owner, { limit }), hasCode('invalid'));
});

test('missing and foreign messages cannot be read or changed, and terminal updates are conditional', async (t) => {
  const { owner, other, id, logs } = setup(t);
  const key = id('audit');
  assert.equal(await logs.findById(owner, key), null);
  await assert.rejects(logs.recordResult(owner, key, 0, 'failed'), hasCode('not_found'));

  const created = await logs.create(owner, notificationInput(key), new Date(createdAt));
  assert.equal(await logs.findById(other, key), null);
  await assert.rejects(logs.recordResult(other, key, 0, 'delivered'), hasCode('not_found'));
  await assert.rejects(logs.create(other, notificationInput(key)), hasCode('conflict'));
  assert.deepEqual(await logs.findById(owner, key), created);

  const results = await Promise.allSettled(['delivered', 'failed'].map(
    (status) => logs.recordResult(owner, key, 0, status, new Date(deliveredAt)),
  ));
  const [winner] = results.filter((result) => result.status === 'fulfilled');
  const [loser] = results.filter((result) => result.status === 'rejected');
  assert.equal(loser.reason.code, 'conflict');
  assert.deepEqual(await logs.findById(owner, key), {
    ...created, status: winner.value.status, updatedAt: deliveredAt, lastAttemptAt: deliveredAt,
    revision: 1, attemptCount: 1,
  });
});

test('preference defaults are owner-scoped and competing replacements preserve one winning revision', async (t) => {
  const { owner, other, preferences } = setup(t);
  assert.deepEqual(await preferences.get(owner), defaultPreferences(owner));
  const initial = await preferences.save(owner, emailOnly, null, new Date(createdAt));
  assert.equal(initial.revision, 0);
  assert.deepEqual(await preferences.get(other), defaultPreferences(other));

  await assert.rejects(preferences.save(owner, emailOnly, null), hasCode('conflict'));
  await assert.rejects(preferences.save(other, emailOnly, initial.revision), hasCode('conflict'));
  const candidates = [{ ...emailOnly, push: true }, { ...emailOnly, sms: true }];
  const results = await Promise.allSettled(candidates.map(
    (candidate) => preferences.save(owner, candidate, initial.revision, new Date(deliveredAt)),
  ));
  const [winner] = results.filter((result) => result.status === 'fulfilled');
  const [loser] = results.filter((result) => result.status === 'rejected');
  assert.equal(loser.reason.code, 'conflict');
  assert.equal(winner.value.revision, 1);
  assert.deepEqual(await preferences.get(owner), winner.value);
  assert.deepEqual(await preferences.get(other), defaultPreferences(other));
});

async function http(t, dependencies, actor) {
  const server = createApp(async () => true, {
    ...dependencies,
    verifyBearerToken: async (token) => token === 'integration-token' ? { userId: actor.recipientId } : null,
  }).listen(0, '127.0.0.1');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  await once(server, 'listening');
  return (path, options = {}) => globalThis.fetch(`http://127.0.0.1:${server.address().port}${path}`, {
    ...options,
    headers: { Authorization: 'Bearer integration-token', 'X-Correlation-ID': 'notification-test', ...options.headers },
  });
}

const contract = await loadContract('svc-08');
const preferencesPath = '/v1/users/{userId}/notification-preferences';
const historyPath = '/v1/users/{userId}/notifications';
const forUser = (path, user) => path.replace('{userId}', user.recipientId);
const replace = (body) => ({ method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

async function assertResponse(response, path, method, status) {
  assert.equal(response.status, status);
  const actual = await response.json();
  const spec = contract.paths[path][method].responses[status];
  for (const name of ['X-Request-ID', 'X-Correlation-ID']) {
    assert.ok(validatePayload(spec.headers[name].schema, response.headers.get(name)).valid, name);
  }
  const { valid, errors } = validatePayload(spec.content['application/json'].schema, actual);
  assert.ok(valid, JSON.stringify(errors));
  if (status >= 400) {
    assert.equal(actual.error.requestId, response.headers.get('X-Request-ID'));
    assert.equal(actual.error.correlationId, response.headers.get('X-Correlation-ID'));
  }
  return actual;
}

test('HTTP preferences return defaults, persist replacements and reject invalid requests', async (t) => {
  const data = setup(t);
  const request = await http(t, data, data.owner);
  const path = forUser(preferencesPath, data.owner);
  const response = await request(path);
  assert.equal(response.headers.get('X-Correlation-ID'), 'notification-test');
  assert.deepEqual(await assertResponse(response, preferencesPath, 'get', 200), { email: false, sms: false, push: false });
  assert.deepEqual(await assertResponse(await request(path, replace(emailOnly)), preferencesPath, 'put', 200), emailOnly);
  assert.deepEqual(await assertResponse(await request(path), preferencesPath, 'get', 200), emailOnly);
  assert.deepEqual(await assertResponse(await request(path, replace({ ...emailOnly, sms: true })), preferencesPath, 'put', 200),
    { ...emailOnly, sms: true });
  await assertResponse(await request(path, replace({ ...emailOnly, push: 'true' })), preferencesPath, 'put', 422);
  await assertResponse(await request(path, replace({ email: true })), preferencesPath, 'put', 422);
  await assertResponse(await request(path, { ...replace(emailOnly), body: '{' }), preferencesPath, 'put', 400);
  await assertResponse(await request(forUser(preferencesPath, { recipientId: 'bad%2Fid' })), preferencesPath, 'get', 400);
});

test('HTTP history pages are scoped to the verified recipient and omit internal fields', async (t) => {
  const data = setup(t);
  const { owner, other, logs, id } = data;
  await logs.create(owner, notificationInput(id('old')), new Date(createdAt));
  await logs.create(owner, notificationInput(id('new')), new Date(deliveredAt));
  await logs.create(other, notificationInput(id('foreign')), new Date(deliveredAt));
  const request = await http(t, data, owner);
  const otherRequest = await http(t, data, other);
  const path = forUser(historyPath, owner);
  const first = await assertResponse(await request(path + '?limit=1'), historyPath, 'get', 200);
  assert.deepEqual(first.items, [{ id: first.items[0].id, channel: 'push', status: 'pending', createdAt: deliveredAt }]);
  assert.ok(first.items[0].id.endsWith('-new'));
  assert.ok(first.page.nextCursor);
  const cursor = encodeURIComponent(first.page.nextCursor);
  const last = await assertResponse(await request(path + '?limit=2&cursor=' + cursor), historyPath, 'get', 200);
  assert.equal(last.items.length, 1);
  assert.ok(last.items[0].id.endsWith('-old'));
  assert.equal(last.page.nextCursor, null);
  for (const query of ['limit=0', 'limit=101', 'limit=2.5', 'limit=1&limit=2', 'cursor=invalid']) {
    await assertResponse(await request(path + '?' + query), historyPath, 'get', 400);
  }
  await assertResponse(await otherRequest(forUser(historyPath, other) + '?cursor=' + cursor), historyPath, 'get', 400);
  await assertResponse(await otherRequest(path), historyPath, 'get', 404);
  await assertResponse(await otherRequest(forUser(preferencesPath, owner), replace(emailOnly)), preferencesPath, 'put', 404);
  const unverified = await request(path, { headers: { Authorization: 'Bearer unverified', 'X-User-ID': owner.recipientId } });
  assert.equal(unverified.headers.get('WWW-Authenticate'), 'Bearer');
  await assertResponse(unverified, historyPath, 'get', 401);
});

test('concurrent HTTP replacements from the same revision preserve exactly one write', async (t) => {
  const data = setup(t);
  const { owner, preferences } = data;
  await preferences.save(owner, emailOnly, null);
  let count = 0;
  const { promise, resolve } = Promise.withResolvers();
  const request = await http(t, {
    ...data,
    preferences: {
      async get(access) {
        const snapshot = await preferences.get(access);
        if (++count === 2) resolve();
        await promise;
        return snapshot;
      },
      save: preferences.save.bind(preferences),
    },
  }, owner);
  const path = forUser(preferencesPath, owner);
  const replies = await Promise.all([
    request(path, { ...replace({ ...emailOnly, sms: true }), signal: globalThis.AbortSignal.timeout(5000) }),
    request(path, { ...replace({ ...emailOnly, push: true }), signal: globalThis.AbortSignal.timeout(5000) }),
  ]);
  assert.deepEqual(replies.map(({ status }) => status).sort(), [200, 409]);
  const winner = await assertResponse(replies.find(({ status }) => status === 200), preferencesPath, 'put', 200);
  const failure = await assertResponse(replies.find(({ status }) => status === 409), preferencesPath, 'put', 409);
  assert.equal(failure.error.code, 'CONFLICT');
  assert.equal(failure.error.message, 'The request conflicts with the current resource state.');
  assert.equal(failure.error.correlationId, 'notification-test');
  const { revision, updatedAt, userId, ...channels } = await preferences.get(owner);
  assert.equal(revision, 1);
  assert.equal(userId, owner.recipientId);
  assert.ok(updatedAt);
  assert.deepEqual(channels, winner);
});

test('HTTP storage errors are sanitized and the packaged app rejects unverified callers', async (t) => {
  const socket = createServer((connection) => connection.destroy()).listen(0, '127.0.0.1');
  t.after(() => new Promise((resolve) => socket.close(resolve)));
  await once(socket, 'listening');
  const client = createNotificationDocumentClient(`http://127.0.0.1:${socket.address().port}`);
  t.after(() => client.destroy());
  const owner = { recipientId: 'transport-test' };
  const request = await http(t, {
    preferences: new DynamoDbNotificationPreferencesRepository(client),
    logs: new DynamoDbMessageLogRepository(client),
  }, owner);
  const path = forUser(preferencesPath, owner);
  const failure = await assertResponse(await request(path), preferencesPath, 'get', 500);
  assert.deepEqual(Object.keys(failure.error).sort(), ['code', 'correlationId', 'message', 'requestId', 'status']);
  assert.equal(failure.error.message, 'An unexpected error occurred.');
  await assertResponse(await request(path, replace(emailOnly)), preferencesPath, 'put', 500);
  await assertResponse(await request(forUser(historyPath, owner)), historyPath, 'get', 500);

  const stored = setup(t);
  const original = await stored.preferences.save(stored.owner, emailOnly, null);
  const unavailable = new DynamoDbNotificationPreferencesRepository(client);
  const writeRequest = await http(t, {
    logs: stored.logs,
    preferences: {
      get: stored.preferences.get.bind(stored.preferences),
      save: unavailable.save.bind(unavailable),
    },
  }, stored.owner);
  const rejectedWrite = await assertResponse(
    await writeRequest(forUser(preferencesPath, stored.owner), replace({ ...emailOnly, sms: true })),
    preferencesPath, 'put', 500,
  );
  assert.equal(rejectedWrite.error.code, 'INTERNAL_ERROR');
  assert.equal(rejectedWrite.error.message, 'An unexpected error occurred.');
  assert.deepEqual(await stored.preferences.get(stored.owner), original);

  const server = app.listen(0, '127.0.0.1');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  await once(server, 'listening');
  const result = await globalThis.fetch(`http://127.0.0.1:${server.address().port}${path}`, {
    headers: { Authorization: 'Bearer integration-token', 'X-User-ID': owner.recipientId },
  });
  await assertResponse(result, preferencesPath, 'get', 401);
  const unauthorizedPut = await globalThis.fetch(`http://127.0.0.1:${server.address().port}${path}`, replace(emailOnly));
  await assertResponse(unauthorizedPut, preferencesPath, 'put', 401);
});

test('simulated delivery honors DynamoDB preferences and persists outcomes across processes', async (t) => {
  const { owner, id, logs, preferences } = setup(t);
  const provider = new SimulatedDeliveryProvider({ sms: 'failed' });
  const deliver = (input) => deliverNotification({ ...input, ...owner }, { preferences, logs, provider });
  const skipped = notificationInput(id('skipped'));
  assert.equal((await deliver(skipped)).status, 'skipped');
  await preferences.save(owner, { email: true, sms: true, push: false }, null);
  assert.equal((await deliver(skipped)).status, 'skipped');
  assert.equal(await logs.findById(owner, skipped.id), null);

  for (const [channel, expected] of [['email', 'delivered'], ['sms', 'failed']]) {
    const input = { ...notificationInput(id(channel)), channel };
    const { status, message } = await deliver(input);
    assert.equal(status, expected);
    assert.equal(message.correlationId, input.correlationId);
    assert.equal(message.attemptCount, 1);
    assert.equal(message.revision, 1);
    const { stdout } = await run(process.execPath, [worker, 'read', owner.recipientId, input.id], { timeout: 6000 });
    assert.deepEqual(JSON.parse(stdout)[0], message);
  }
});

test('concurrent use cases reserve a message ID before the simulated provider runs', async (t) => {
  const { owner, id, logs, preferences } = setup(t);
  await preferences.save(owner, { ...emailOnly, push: true }, null);
  const request = { ...notificationInput(id('concurrent')), ...owner };
  const { promise: started, resolve: start } = Promise.withResolvers();
  const { promise: finish, resolve: release } = Promise.withResolvers();
  let calls = 0;
  const provider = { async deliver() { calls++; start(); await finish; return 'delivered'; } };
  const dependencies = { preferences, logs, provider };
  const first = deliverNotification(request, dependencies);
  try {
    await Promise.race([started, first]);
    assert.equal((await logs.findById(owner, request.id)).status, 'pending');
    await assert.rejects(deliverNotification(request, dependencies), hasCode('conflict'));
  } finally {
    release();
    await first;
  }
  assert.equal(calls, 1);
  assert.equal((await first).status, 'delivered');
  const message = await logs.findById(owner, request.id);
  assert.equal(message.status, 'delivered');
  assert.equal(message.attemptCount, 1);
  assert.equal(message.revision, 1);
});

test('a DynamoDB connection failure prevents simulated delivery', async (t) => {
  const socket = createServer((connection) => connection.destroy()).listen(0, '127.0.0.1');
  t.after(() => new Promise((resolve) => socket.close(resolve)));
  await once(socket, 'listening');
  const client = createNotificationDocumentClient(`http://127.0.0.1:${socket.address().port}`);
  t.after(() => client.destroy());
  const request = { ...notificationInput(), recipientId: 'delivery-transport-test' };
  await assert.rejects(deliverNotification(request, {
    preferences: new DynamoDbNotificationPreferencesRepository(client),
    logs: new DynamoDbMessageLogRepository(client),
    provider: { deliver: () => assert.fail('Unexpected delivery while storage is unavailable') },
  }), hasCode('storage_failure'));
});
