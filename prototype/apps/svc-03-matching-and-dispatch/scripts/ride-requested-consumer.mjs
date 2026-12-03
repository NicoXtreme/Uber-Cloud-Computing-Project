import console from 'node:console';
import { setTimeout as sleep } from 'node:timers/promises';

const PROCESSED_TTL_SECONDS = 12 * 60 * 60;
const PROCESSED_KEY = (eventId) => `dispatch:event:${eventId}:processed`;

function adaptRideRequested(event) {
  if (!event || typeof event !== 'object') return null;
  const type = event.eventType ?? event.type;
  if (type !== 'RideRequested') return null;
  const payload = event.payload ?? event.data;
  const eventId = event.eventId;
  const correlationId = event.correlationId;
  if (!eventId || !correlationId || !payload || typeof payload !== 'object') return null;
  const rideRequestId = payload.rideRequestId ?? payload.requestId;
  const { riderId, pickup, destination, serviceType, quote, requestedAt } = payload;
  if (!rideRequestId || !riderId || !pickup || !destination || !serviceType) return null;
  return {
    adapted: {
      schemaVersion: '1',
      eventId,
      eventType: 'RideRequested',
      producer: 'svc-02',
      correlationId,
      payload: {
        rideRequestId,
        riderId,
        pickup,
        destination,
        serviceType,
        ...(quote && typeof quote === 'object' ? { quote: { quoteId: quote.quoteId ?? quote.id } } : {}),
        requestedAt: requestedAt ?? event.occurredAt ?? new Date().toISOString(),
      },
    },
    original: event,
  };
}

async function markProcessedIfAbsent(redis, eventId) {
  const key = PROCESSED_KEY(eventId);
  const reply = await redis.set(key, '1', { NX: true, EX: PROCESSED_TTL_SECONDS });
  return reply === 'OK';
}

async function unmarkProcessed(redis, eventId) {
  await redis.del(PROCESSED_KEY(eventId));
}

export async function processRideRequestedMessage({ body, handler, redis, contextStore, contextTtlSeconds }) {
  let parsed;
  try {
    parsed = JSON.parse(body);
  } catch {
    return 'invalid';
  }
  const adaptation = adaptRideRequested(parsed);
  if (!adaptation) return 'invalid';
  const { adapted } = adaptation;
  const claimed = await markProcessedIfAbsent(redis, adapted.eventId);
  if (!claimed) return 'duplicate';
  let result;
  try {
    result = await handler(adapted);
  } catch (error) {
    await unmarkProcessed(redis, adapted.eventId);
    throw error;
  }
  if (result?.status === 'offered' && contextStore) {
    const context = {
      riderId: adapted.payload.riderId,
      correlationId: adapted.correlationId,
      ...(adapted.eventId ? { causationId: adapted.eventId } : {}),
      ...(adapted.payload.quote?.quoteId ? { quoteId: adapted.payload.quote.quoteId } : {}),
    };
    try {
      await contextStore.put(adapted.payload.rideRequestId, context, contextTtlSeconds);
    } catch (error) {
      await unmarkProcessed(redis, adapted.eventId);
      throw error;
    }
  }
  return result?.status ?? 'ok';
}

export function startRideRequestedConsumer({ sqs, handler, redis, contextStore, contextTtlSeconds = 15 * 60, queueName = 'svc-03-events', pollIntervalMs = 500, maxMessages = 10, waitSeconds = 2, logger = console }) {
  let stopped = false;
  let running;

  async function loop() {
    let queueUrl;
    while (!stopped) {
      try {
        if (!queueUrl) {
          const { QueueUrl } = await sqs('GetQueueUrl', { QueueName: queueName });
          queueUrl = QueueUrl;
        }
        const { Messages = [] } = await sqs('ReceiveMessage', { QueueUrl: queueUrl, WaitTimeSeconds: waitSeconds, MaxNumberOfMessages: maxMessages });
        for (const { Body, ReceiptHandle } of Messages) {
          if (stopped) break;
          try {
            await processRideRequestedMessage({ body: Body, handler, redis, contextStore, contextTtlSeconds });
            await sqs('DeleteMessage', { QueueUrl: queueUrl, ReceiptHandle });
          } catch (error) {
            logger.error?.('svc-03 ride-requested consumer failed to process message', error);
          }
        }
      } catch (error) {
        logger.error?.('svc-03 ride-requested consumer poll failed', error);
        queueUrl = undefined;
        await sleep(pollIntervalMs);
      }
    }
  }

  running = loop();

  return async function stop() {
    stopped = true;
    try {
      await running;
    } catch {
      // swallow: logged inside the loop
    }
  };
}
