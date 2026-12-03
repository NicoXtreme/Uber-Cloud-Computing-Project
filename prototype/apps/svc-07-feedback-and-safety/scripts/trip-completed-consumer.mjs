import console from 'node:console';
import { setTimeout as sleep } from 'node:timers/promises';

function adaptTripCompleted(event) {
  if (!event || typeof event !== 'object') return null;
  const type = event.eventType ?? event.type;
  if (type !== 'TripCompleted') return null;
  const source = event.producer ?? event.source;
  if (source !== 'svc-04') return null;
  const payload = event.payload ?? event.data;
  if (!payload || typeof payload !== 'object') return null;
  const rideRequestId = payload.rideRequestId ?? payload.requestId;
  const { tripId, riderId, driverId, completedAt, distanceMeters, durationSeconds } = payload;
  if (!tripId || !riderId || !driverId || !completedAt || !rideRequestId) return null;
  return {
    schemaVersion: '1.0',
    eventId: event.eventId,
    eventType: 'TripCompleted',
    producer: 'svc-04',
    correlationId: event.correlationId,
    occurredAt: event.occurredAt,
    payload: {
      tripId, rideRequestId, riderId, driverId, completedAt,
      distanceMeters: distanceMeters ?? 0,
      durationSeconds: durationSeconds ?? 0,
    },
  };
}

export function startTripCompletedConsumer({
  sqs, handler, queueName = 'svc-07-events', waitSeconds = 2, maxMessages = 10, pollIntervalMs = 500, logger = console,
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
            let parsed;
            try { parsed = JSON.parse(Body); } catch { continue; }
            const adapted = adaptTripCompleted(parsed);
            if (!adapted) {
              await sqs('DeleteMessage', { QueueUrl: queueUrl, ReceiptHandle });
              continue;
            }
            await handler(adapted);
            await sqs('DeleteMessage', { QueueUrl: queueUrl, ReceiptHandle });
          } catch (error) {
            logger.error?.('svc-07 trip-completed consumer failed to process message', error);
          }
        }
      } catch (error) {
        logger.error?.('svc-07 trip-completed consumer poll failed', error);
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

export { adaptTripCompleted };
