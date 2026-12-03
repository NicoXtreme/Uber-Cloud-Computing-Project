import console from 'node:console';
import { setTimeout as sleep } from 'node:timers/promises';

export async function processTripCompletedMessage({ body, handler, publish }) {
  let parsed;
  try {
    parsed = JSON.parse(body);
  } catch {
    return 'invalid';
  }
  const result = await handler(parsed);
  if (result.status !== 'processed') return result.status;
  if (!result.idempotentReplay) {
    await publish(result.event);
  }
  return result.event.type === 'PaymentCaptured' ? 'captured' : 'failed';
}

export function startTripCompletedConsumer({
  sqs,
  handler,
  publish,
  queueName = 'svc-06-events',
  pollIntervalMs = 500,
  maxMessages = 10,
  waitSeconds = 2,
  logger = console,
}) {
  let stopped = false;
  let queueUrl;

  async function loop() {
    while (!stopped) {
      try {
        if (!queueUrl) {
          const { QueueUrl } = await sqs('GetQueueUrl', { QueueName: queueName });
          queueUrl = QueueUrl;
        }
        const { Messages = [] } = await sqs('ReceiveMessage', {
          QueueUrl: queueUrl, WaitTimeSeconds: waitSeconds, MaxNumberOfMessages: maxMessages,
        });
        for (const { Body, ReceiptHandle } of Messages) {
          if (stopped) break;
          try {
            await processTripCompletedMessage({ body: Body, handler, publish });
            await sqs('DeleteMessage', { QueueUrl: queueUrl, ReceiptHandle });
          } catch (error) {
            logger.error?.('svc-06 trip-completed consumer failed to process message', error);
          }
        }
      } catch (error) {
        logger.error?.('svc-06 trip-completed consumer poll failed', error);
        queueUrl = undefined;
        await sleep(pollIntervalMs);
      }
    }
  }

  const running = loop();

  return async function stop() {
    stopped = true;
    try {
      await running;
    } catch {
      // logged inside the loop
    }
  };
}
