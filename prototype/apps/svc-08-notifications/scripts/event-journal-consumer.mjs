import console from 'node:console';
import { setTimeout as sleep } from 'node:timers/promises';

export function startEventJournalConsumer({
  sqs, journal, queueName = 'svc-08-events', waitSeconds = 2, maxMessages = 10, pollIntervalMs = 500, logger = console,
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
            const parsed = JSON.parse(Body);
            journal.record(parsed);
            await sqs('DeleteMessage', { QueueUrl: queueUrl, ReceiptHandle });
          } catch (error) {
            logger.error?.('svc-08 event-journal consumer failed to record message', error);
          }
        }
      } catch (error) {
        logger.error?.('svc-08 event-journal consumer poll failed', error);
        queueUrl = undefined;
        await sleep(pollIntervalMs);
      }
    }
  }

  const running = loop();
  return async function stop() {
    stopped = true;
    try { await running; } catch { /* logged inside */ }
  };
}
