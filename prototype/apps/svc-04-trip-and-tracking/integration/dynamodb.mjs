import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import process from 'node:process';
import test from 'node:test';
import { fileURLToPath, URL } from 'node:url';
import { promisify } from 'node:util';
import { DeleteCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { TripDomainError } from '../dist/domain/trip.js';
import { TripRepositoryError } from '../dist/domain/trip-repository.js';
import { createTripDocumentClient, tripTable } from '../dist/infrastructure/dynamodb.js';
import { DynamoDbTripRepository } from '../dist/infrastructure/dynamodb-trip-repository.js';
import {
  completionTime, creationTime, newTrip, pickupTime, updatedDestination, updateTime,
} from '../test-support/trip.mjs';

const worker = fileURLToPath(new URL('./trip-process.mjs', import.meta.url));
const run = promisify(execFile);
const createdAt = new Date(creationTime);
const startedAt = new Date(pickupTime);
const changedAt = new Date(updateTime);
const completedAt = new Date(completionTime);

function setup(t) {
  const id = `svc04-${randomUUID()}`;
  const client = createTripDocumentClient();
  t.after(async () => {
    try {
      await client.send(new DeleteCommand({
        TableName: tripTable,
        Key: { trip_id: id },
      }));
    } finally {
      client.destroy();
    }
  });
  return { id, client, repository: new DynamoDbTripRepository(client) };
}

function repositoryError(code) {
  return (error) => error instanceof TripRepositoryError && error.code === code;
}

test('a second SVC-04 process reads the persisted trip after the writer exits', { timeout: 15000 }, async (t) => {
  const { id, repository } = setup(t);
  const written = JSON.parse((await run(process.execPath, [worker, 'create', id], { timeout: 6000 })).stdout);
  const read = JSON.parse((await run(process.execPath, [worker, 'read', id], { timeout: 6000 })).stdout);
  assert.deepEqual(read, written);
  assert.deepEqual(read, {
    ...newTrip(id),
    status: 'en_route_to_pickup',
    createdAt: creationTime,
    updatedAt: creationTime,
    revision: 0,
  });

  await assert.rejects(
    repository.create({ ...newTrip(id), driverId: 'driver_other' }, createdAt),
    repositoryError('already_exists'),
  );
  await assert.rejects(repository.transition(id, 0, { status: 'completed' }, startedAt), TripDomainError);
  assert.deepEqual(await repository.findById(id), written);
});

test('missing lookups return null and transitions cannot create a trip', { timeout: 10000 }, async (t) => {
  const { id, repository } = setup(t);
  assert.equal(await repository.findById(id), null);
  await assert.rejects(repository.transition(id, 0, { status: 'cancelled' }, startedAt), repositoryError('not_found'));
  assert.equal(await repository.findById(id), null);
});

test('concurrent incompatible transitions commit only one update and persist the winning state', { timeout: 10000 }, async (t) => {
  const { id, client, repository } = setup(t);
  const created = await repository.create(newTrip(id), createdAt);
  const gate = Promise.withResolvers();
  let waiting = 0;

  const secondClient = createTripDocumentClient();
  t.after(() => secondClient.destroy());

  function beforeUpdate(backend) {
    return {
      async send(command) {
        if (command instanceof UpdateCommand) {
          waiting += 1;
          if (waiting === 2) gate.resolve();
          await gate.promise;
        }
        return backend.send(command);
      },
    };
  }

  const first = new DynamoDbTripRepository(beforeUpdate(client));
  const second = new DynamoDbTripRepository(beforeUpdate(secondClient));
  const results = await Promise.allSettled([
    first.transition(id, created.revision, { status: 'in_progress' }, startedAt),
    second.transition(id, created.revision, { status: 'cancelled', reason: 'Rider cancelled' }, startedAt),
  ]);
  assert.equal(waiting, 2);

  const successes = results.filter((result) => result.status === 'fulfilled');
  const failures = results.filter((result) => result.status === 'rejected');
  assert.equal(successes.length, 1);
  assert.equal(failures.length, 1);
  assert.ok(repositoryError('conflict')(failures[0].reason));
  assert.equal(failures[0].reason.cause.name, 'ConditionalCheckFailedException');
  assert.equal(successes[0].value.revision, 1);
  assert.deepEqual(await repository.findById(id), successes[0].value);
  await assert.rejects(repository.transition(id, 0, { status: 'cancelled' }, completedAt), repositoryError('conflict'));
});

test('lifecycle transitions persist destination updates and terminal completion in DynamoDB Local', { timeout: 10000 }, async (t) => {
  const { id, repository } = setup(t);
  await repository.create(newTrip(id), createdAt);
  const started = await repository.transition(id, 0, { status: 'in_progress' }, startedAt);
  assert.equal(started.revision, 1);
  assert.equal(started.status, 'in_progress');

  const rerouted = await repository.transition(id, 1, { destination: updatedDestination }, changedAt);
  assert.equal(rerouted.revision, 2);
  assert.deepEqual(rerouted.destination, updatedDestination);

  const completed = await repository.transition(id, 2, { status: 'completed' }, completedAt);
  assert.equal(completed.revision, 3);
  assert.equal(completed.status, 'completed');
  assert.deepEqual(await repository.findById(id), completed);
});
