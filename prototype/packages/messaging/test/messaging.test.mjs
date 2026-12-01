import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createConsumerEventKey,
  DEFAULT_MESSAGE_DELIVERY_POLICY,
  InvalidMessageError,
  parseJsonMessage,
  processMessage,
  retryVisibilityTimeout,
} from '../dist/index.js';

function createHarness() {
  const completed = new Set();
  const calls = [];
  const idempotencyStore = {
    async executeOnce(key, operation) {
      if (completed.has(key)) return 'duplicate';
      await operation();
      completed.add(key);
      return 'executed';
    },
  };
  const transport = {
    async sendToDeadLetterQueue(queueUrl, body) {
      calls.push({ operation: 'dead-letter', queueUrl, body });
    },
    async acknowledge(queueUrl, receiptHandle) {
      calls.push({ operation: 'acknowledge', queueUrl, receiptHandle });
    },
    async changeVisibility(queueUrl, receiptHandle, seconds) {
      calls.push({ operation: 'visibility', queueUrl, receiptHandle, seconds });
    },
  };
  return { calls, completed, idempotencyStore, transport };
}

function options(harness, overrides = {}) {
  return {
    consumerId: 'svc-03',
    queueUrl: 'source',
    deadLetterQueueUrl: 'dead-letter',
    delivery: { body: '{"id":"event-1"}', receiptHandle: 'receipt-1', receiveCount: 1 },
    transport: harness.transport,
    idempotencyStore: harness.idempotencyStore,
    parse: (body) => parseJsonMessage(body, (value) => (
      typeof value === 'object' && value !== null && 'id' in value && typeof value.id === 'string'
    )),
    eventId: (message) => message.id,
    handle: async () => {},
    ...overrides,
  };
}

test('retry delays are exponential, capped, and bounded by the visibility timeout', () => {
  assert.deepEqual([1, 2, 3, 4, 5].map((count) => retryVisibilityTimeout(count)), [5, 10, 20, 30, 30]);
  assert.equal(DEFAULT_MESSAGE_DELIVERY_POLICY.visibilityTimeoutSeconds, 30);
  assert.equal(DEFAULT_MESSAGE_DELIVERY_POLICY.maxReceiveCount, 3);
  assert.throws(() => retryVisibilityTimeout(0), RangeError);
  assert.throws(() => retryVisibilityTimeout(1, {
    ...DEFAULT_MESSAGE_DELIVERY_POLICY,
    retryMaximumDelaySeconds: 31,
  }), RangeError);
});

test('invalid JSON is routed directly to the consumer DLQ and acknowledged', async () => {
  const harness = createHarness();
  let handled = false;
  const result = await processMessage(options(harness, {
    delivery: { body: '{invalid', receiptHandle: 'receipt-invalid', receiveCount: 1 },
    handle: async () => { handled = true; },
  }));

  assert.deepEqual(result, { status: 'dead_lettered' });
  assert.equal(handled, false);
  assert.deepEqual(harness.calls.map(({ operation }) => operation), ['dead-letter', 'acknowledge']);
  assert.equal(harness.calls[0].queueUrl, 'dead-letter');
  assert.equal(harness.calls[0].body, '{invalid');
  assert.equal(harness.completed.size, 0);
});

test('semantically invalid events are dead-lettered rather than retried', async () => {
  const harness = createHarness();
  const result = await processMessage(options(harness, {
    handle: async () => {
      throw new InvalidMessageError('Unsupported event for this consumer.');
    },
  }));

  assert.deepEqual(result, { status: 'dead_lettered' });
  assert.deepEqual(harness.calls.map(({ operation }) => operation), ['dead-letter', 'acknowledge']);
  assert.equal(harness.completed.size, 0);
});

test('messages without a usable event ID are dead-lettered', async () => {
  const harness = createHarness();
  const result = await processMessage(options(harness, {
    delivery: { body: '{"id":" "}', receiptHandle: 'receipt-no-id', receiveCount: 1 },
  }));

  assert.deepEqual(result, { status: 'dead_lettered' });
  assert.deepEqual(harness.calls.map(({ operation }) => operation), ['dead-letter', 'acknowledge']);
});

test('transient handler failures schedule bounded redelivery without acknowledging', async () => {
  const harness = createHarness();
  const failure = new Error('temporary database outage');
  const result = await processMessage(options(harness, {
    delivery: { body: '{"id":"event-1"}', receiptHandle: 'receipt-2', receiveCount: 2 },
    handle: async () => { throw failure; },
  }));

  assert.deepEqual(result, {
    status: 'retry_scheduled',
    error: failure,
    visibilityTimeoutSeconds: 10,
  });
  assert.deepEqual(harness.calls, [{
    operation: 'visibility',
    queueUrl: 'source',
    receiptHandle: 'receipt-2',
    seconds: 10,
  }]);
  assert.equal(harness.completed.size, 0);
});

test('idempotency keys isolate the same event across consumers and suppress same-consumer duplicates', async () => {
  const harness = createHarness();
  let handled = 0;
  const first = await processMessage(options(harness, {
    handle: async () => { handled += 1; },
  }));
  const duplicate = await processMessage(options(harness, {
    delivery: { body: '{"id":"event-1"}', receiptHandle: 'receipt-2', receiveCount: 2 },
    handle: async () => { handled += 1; },
  }));
  const otherConsumer = await processMessage(options(harness, {
    consumerId: 'svc-05',
    handle: async () => { handled += 1; },
  }));

  assert.deepEqual([first.status, duplicate.status, otherConsumer.status], ['processed', 'duplicate', 'processed']);
  assert.equal(handled, 2);
  assert.equal(createConsumerEventKey('svc-03', 'event-1'), JSON.stringify(['svc-03', 'event-1']));
  assert.notEqual(createConsumerEventKey('svc-03', 'event-1'), createConsumerEventKey('svc-05', 'event-1'));
  assert.throws(() => createConsumerEventKey(' ', 'event-1'), TypeError);
});

test('failure to dead-letter is surfaced and the source message stays unacknowledged', async () => {
  const harness = createHarness();
  const failure = new Error('DLQ unavailable');
  harness.transport.sendToDeadLetterQueue = async () => { throw failure; };

  await assert.rejects(processMessage(options(harness, {
    delivery: { body: '{invalid', receiptHandle: 'receipt-3', receiveCount: 1 },
  })), failure);
  assert.deepEqual(harness.calls, []);
});
