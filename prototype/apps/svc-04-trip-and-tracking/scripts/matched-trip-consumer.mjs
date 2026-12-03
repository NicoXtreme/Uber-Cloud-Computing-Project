import { readFile } from 'node:fs/promises';
import { URL } from 'node:url';

let validatePayload = null;
let schema = null;
try {
  ({ validatePayload } = await import('../../../packages/contracts/scripts/openapi.mjs'));
  schema = JSON.parse(await readFile(
    new URL('../../../packages/contracts/events/v1.schema.json', import.meta.url),
    'utf8',
  ));
} catch (error) {
  if (error?.code !== 'ERR_MODULE_NOT_FOUND' && error?.code !== 'ENOENT' && error?.code !== 'MODULE_NOT_FOUND') throw error;
  console.warn('[svc-04 matched-trip-consumer] schema validation disabled; falling back to shape check', { code: error.code });
}

export function matchedTripId(requestId) {
  return `trip_${requestId}`;
}

export async function applyRideMatched(repository, event) {
  if (event?.type !== 'RideMatched' || event.source !== 'svc-03') return 'invalid';
  if (validatePayload && schema && !validatePayload(schema, event).valid) return 'invalid';
  if (typeof event?.data?.requestId !== 'string' ||
      typeof event?.data?.riderId !== 'string' ||
      typeof event?.data?.driverId !== 'string') return 'invalid';

  const { requestId, riderId, driverId } = event.data;
  const tripId = typeof event.data.tripId === 'string'
    ? event.data.tripId
    : matchedTripId(requestId);
  const existing = await repository.findById(tripId);
  if (existing) {
    if (existing.rideRequestId !== requestId ||
        existing.riderId !== riderId ||
        existing.driverId !== driverId) return 'invalid';
    return 'ignored';
  }

  const input = {
    id: tripId,
    rideRequestId: requestId,
    riderId,
    driverId,
    matchedEventId: event.eventId,
  };
  if (event.data.pickup) input.pickup = event.data.pickup;
  if (event.data.destination) input.destination = event.data.destination;

  try {
    await repository.create(input, new Date(event.occurredAt));
    return 'applied';
  } catch (error) {
    if (error.code !== 'already_exists') throw error;
    const concurrent = await repository.findById(tripId);
    if (concurrent?.rideRequestId === requestId &&
        concurrent.riderId === riderId &&
        concurrent.driverId === driverId) return 'ignored';
    throw error;
  }
}

export async function pollRideMatched(sqs, repository) {
  const { QueueUrl } = await sqs('GetQueueUrl', { QueueName: 'svc-04-events' });
  const { Messages = [] } = await sqs('ReceiveMessage', {
    QueueUrl,
    WaitTimeSeconds: 2,
    MaxNumberOfMessages: 10,
  });
  let applied = 0;
  let ignored = 0;
  let invalid = 0;
  for (const { Body, ReceiptHandle } of Messages) {
    let event;
    try {
      event = JSON.parse(Body);
    } catch {
      invalid += 1;
      continue;
    }
    try {
      const result = await applyRideMatched(repository, event);
      if (result === 'invalid') {
        invalid += 1;
        continue;
      }
      await sqs('DeleteMessage', { QueueUrl, ReceiptHandle });
      if (result === 'applied') applied += 1;
      if (result === 'ignored') ignored += 1;
    } catch {
      // Transient storage failures stay unacknowledged for redelivery.
    }
  }
  return { applied, ignored, invalid };
}
