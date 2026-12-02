import { readFile } from 'node:fs/promises';
import { URL } from 'node:url';
import { validatePayload } from '../../../packages/contracts/scripts/openapi.mjs';

const schema = JSON.parse(await readFile(new URL('../../../packages/contracts/events/v1.schema.json', import.meta.url), 'utf8'));
const outcomes = new Map([['RideMatched', 'matched'], ['NoDriverFound', 'no_driver_found']]);

export async function applyMatchingOutcome(repository, event) {
  const status = outcomes.get(event?.type);
  if (!status || !validatePayload(schema, event).valid) return 'invalid';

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
