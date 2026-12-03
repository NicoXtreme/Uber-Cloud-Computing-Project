import { readFile } from 'node:fs/promises';
import { URL } from 'node:url';

let validatePayload = null;
let schema = null;
try {
  ({ validatePayload } = await import('../../../packages/contracts/scripts/openapi.mjs'));
  schema = JSON.parse(await readFile(new URL('../../../packages/contracts/events/v1.schema.json', import.meta.url), 'utf8'));
} catch (error) {
  if (error?.code !== 'ERR_MODULE_NOT_FOUND' && error?.code !== 'ENOENT' && error?.code !== 'MODULE_NOT_FOUND') throw error;
  console.warn('[svc-02 matching-consumer] schema validation disabled; falling back to shape check', { code: error.code });
}
const outcomes = new Map([['RideMatched', 'matched'], ['NoDriverFound', 'no_driver_found']]);

export async function applyMatchingOutcome(repository, event) {
  const status = outcomes.get(event?.type);
  if (!status) return 'invalid';
  if (validatePayload && schema && !validatePayload(schema, event).valid) return 'invalid';
  if (typeof event?.data?.requestId !== 'string' || typeof event?.data?.riderId !== 'string') return 'invalid';

  const { requestId, riderId } = event.data;
  const ride = await repository.findById(requestId);
  if (!ride || ride.riderId !== riderId) return 'invalid';
  if (ride.status === 'pending_confirmation') throw new Error('The matching outcome is ahead of the ride state.');
  if (ride.status !== 'searching') return 'ignored';

  try {
    await repository.transition(requestId, ride.revision, { status });
    return 'applied';
  } catch (error) {
    if (error.code !== 'conflict') throw error;
    const current = await repository.findById(requestId);
    if (current?.riderId === riderId && current.status !== 'searching' && current.status !== 'pending_confirmation') {
      return 'ignored';
    }
    throw error;
  }
}

export async function pollMatchingOutcomes(sqs, repository) {
  const { QueueUrl } = await sqs('GetQueueUrl', { QueueName: 'svc-02-events' });
  const { Messages = [] } = await sqs('ReceiveMessage', { QueueUrl, WaitTimeSeconds: 2, MaxNumberOfMessages: 10 });
  for (const { Body, ReceiptHandle } of Messages) {
    let event;
    try {
      event = JSON.parse(Body);
    } catch {
      // Malformed messages stay unacknowledged for broker redrive.
      continue;
    }
    if (await applyMatchingOutcome(repository, event) === 'invalid') continue;
    await sqs('DeleteMessage', { QueueUrl, ReceiptHandle });
  }
}
