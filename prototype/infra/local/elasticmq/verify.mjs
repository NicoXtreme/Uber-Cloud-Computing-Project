import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import process from 'node:process';
import test from 'node:test';
import { URL } from 'node:url';
import { createLocalSqs, publishLocalEvent } from './routing.mjs';

const fixtures = JSON.parse(await readFile(new URL('../../../packages/contracts/events/examples.json', import.meta.url), 'utf8'));
const sqs = createLocalSqs(process.env.SQS_ENDPOINT ?? 'http://127.0.0.1:9324');

test('ElasticMQ declares queue and redrive policy for each local subscriber', async () => {
  const { QueueUrls } = await sqs('ListQueues', {});
  for (const subscriber of ['svc-01', 'svc-02', 'svc-03', 'svc-04', 'svc-05', 'svc-06', 'svc-07', 'svc-08', 'demo-worker']) {
    const name = `${subscriber}-events`;
    const { QueueUrl } = await sqs('GetQueueUrl', { QueueName: name });
    assert.ok(QueueUrls.includes(QueueUrl));
    assert.ok(QueueUrls.some((url) => url.endsWith(`/${subscriber}-dlq`)));
    const { Attributes } = await sqs('GetQueueAttributes', { QueueUrl, AttributeNames: ['RedrivePolicy'] });
    const redrive = JSON.parse(Attributes.RedrivePolicy);
    assert.equal(Number(redrive.maxReceiveCount), 3);
    assert.ok(redrive.deadLetterTargetArn.endsWith(`:${subscriber}-dlq`));
  }
});

test('each RideRequested subscriber receives its own unchanged copy', async () => {
  const message = fixtures.RideRequested;
  await publishLocalEvent(sqs, message);
  for (const QueueName of ['svc-03-events', 'svc-05-events', 'demo-worker-events']) {
    const { QueueUrl } = await sqs('GetQueueUrl', { QueueName });
    const { Messages } = await sqs('ReceiveMessage', { QueueUrl, WaitTimeSeconds: 2 });
    assert.equal(Messages.length, 1);
    assert.deepEqual(JSON.parse(Messages[0].Body), message);
    await sqs('DeleteMessage', { QueueUrl, ReceiptHandle: Messages[0].ReceiptHandle });
  }
});
