import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import process from 'node:process';
import test from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import { createLocalSqs } from '../../../infra/local/elasticmq/routing.mjs';

const sqs = createLocalSqs(process.env.SQS_ENDPOINT ?? 'http://127.0.0.1:9324');

async function receiveMessage(queueUrl, waitTimeSeconds = 1) {
  const { Messages = [] } = await sqs('ReceiveMessage', {
    QueueUrl: queueUrl,
    MaxNumberOfMessages: 1,
    WaitTimeSeconds: waitTimeSeconds,
  });
  return Messages[0];
}

test('ElasticMQ redelivers an unacknowledged message and then moves it to the DLQ', async () => {
  const suffix = randomUUID();
  const sourceName = `messaging-it-${suffix}`;
  const deadLetterName = `${sourceName}-dlq`;
  let sourceUrl;
  let deadLetterUrl;

  try {
    ({ QueueUrl: deadLetterUrl } = await sqs('CreateQueue', { QueueName: deadLetterName }));
    const { Attributes = {} } = await sqs('GetQueueAttributes', {
      QueueUrl: deadLetterUrl,
      AttributeNames: ['QueueArn'],
    });
    assert.ok(Attributes.QueueArn);

    ({ QueueUrl: sourceUrl } = await sqs('CreateQueue', {
      QueueName: sourceName,
      Attributes: {
        VisibilityTimeout: '1',
        RedrivePolicy: JSON.stringify({
          deadLetterTargetArn: Attributes.QueueArn,
          maxReceiveCount: '2',
        }),
      },
    }));
    const { Attributes: sourceAttributes = {} } = await sqs('GetQueueAttributes', {
      QueueUrl: sourceUrl,
      AttributeNames: ['VisibilityTimeout', 'RedrivePolicy'],
    });
    assert.equal(sourceAttributes.VisibilityTimeout, '1');
    assert.equal(JSON.parse(sourceAttributes.RedrivePolicy).maxReceiveCount, 2);

    const body = JSON.stringify({ eventId: suffix, type: 'RetryProbe' });
    await sqs('SendMessage', { QueueUrl: sourceUrl, MessageBody: body });

    const firstDelivery = await receiveMessage(sourceUrl, 2);
    assert.equal(firstDelivery.Body, body);
    await pause(1_200);
    const secondDelivery = await receiveMessage(sourceUrl, 2);
    assert.equal(secondDelivery.Body, body);

    await pause(1_200);
    assert.equal(await receiveMessage(sourceUrl, 2), undefined);
    const deadLetter = await receiveMessage(deadLetterUrl, 2);
    assert.equal(deadLetter.Body, body);
  } finally {
    if (sourceUrl) await sqs('DeleteQueue', { QueueUrl: sourceUrl });
    if (deadLetterUrl) await sqs('DeleteQueue', { QueueUrl: deadLetterUrl });
  }
});
