import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:net';
import test from 'node:test';
import { createTrip, restoreTrip, transitionTrip, TripDomainError } from '../dist/domain/trip.js';
import { TripRepositoryError } from '../dist/domain/trip-repository.js';
import { createTripDocumentClient } from '../dist/infrastructure/dynamodb.js';
import { DynamoDbTripRepository } from '../dist/infrastructure/dynamodb-trip-repository.js';
import {
  completionTime, creationTime, newTrip, pickupTime, updatedDestination, updateTime,
} from '../test-support/trip.mjs';

const createdAt = new Date(creationTime);
const startedAt = new Date(pickupTime);
const changedAt = new Date(updateTime);
const completedAt = new Date(completionTime);

test('a new trip starts in en_route_to_pickup with revision zero and clones coordinates', () => {
  const input = newTrip();
  const trip = createTrip(input, createdAt);
  assert.deepEqual(trip, {
    ...input,
    status: 'en_route_to_pickup',
    createdAt: creationTime,
    updatedAt: creationTime,
    revision: 0,
  });
  input.destination.latitude = 0;
  assert.notEqual(trip.destination.latitude, input.destination.latitude);
});

test('trip domain validation rejects invalid identifiers, coordinates, timestamps and cancellation reasons', () => {
  const input = newTrip();
  const invalidInputs = [
    { id: 'bad/id' },
    { riderId: '' },
    { driverId: 'driver with spaces' },
    { rideRequestId: 'ride/1' },
    { destination: { latitude: -91, longitude: 0 } },
    { pickup: { latitude: 0, longitude: Number.NaN } },
  ];
  for (const changes of invalidInputs) {
    assert.throws(() => createTrip({ ...input, ...changes }, createdAt), TripDomainError);
  }
  assert.throws(() => createTrip(input, new Date(Number.NaN)), TripDomainError);

  const valid = createTrip(input, createdAt);
  assert.throws(() => restoreTrip({ ...valid, cancellationReason: 'unexpected' }), TripDomainError);
  assert.throws(() => restoreTrip({ ...valid, updatedAt: '2026-02-30T12:00:00Z' }), TripDomainError);
  assert.throws(() => restoreTrip({ ...valid, updatedAt: '2026-11-25T14:01:00.000Z' }), TripDomainError);
});

test('valid trip lifecycle transitions update status, destination, updatedAt and revision', () => {
  const initial = createTrip(newTrip(), createdAt);
  const inProgress = transitionTrip(initial, { status: 'in_progress' }, startedAt);
  assert.equal(inProgress.status, 'in_progress');
  assert.equal(inProgress.revision, 1);
  assert.equal(inProgress.createdAt, creationTime);
  assert.equal(inProgress.updatedAt, pickupTime);

  const rerouted = transitionTrip(inProgress, { destination: updatedDestination }, changedAt);
  assert.equal(rerouted.status, 'in_progress');
  assert.equal(rerouted.revision, 2);
  assert.deepEqual(rerouted.destination, updatedDestination);

  const completed = transitionTrip(rerouted, { status: 'completed' }, completedAt);
  assert.equal(completed.status, 'completed');
  assert.equal(completed.revision, 3);
  assert.equal(completed.updatedAt, completionTime);
});

test('incompatible, terminal and backwards-timestamp transitions are rejected', () => {
  const initial = createTrip(newTrip(), createdAt);
  assert.throws(() => transitionTrip(initial, { status: 'completed' }, startedAt), TripDomainError);
  assert.throws(
    () => transitionTrip(initial, { status: 'in_progress' }, new Date(createdAt.getTime() - 1)),
    TripDomainError,
  );

  const cancelled = transitionTrip(initial, { status: 'cancelled', reason: 'Rider no-show' }, startedAt);
  assert.equal(cancelled.cancellationReason, 'Rider no-show');
  assert.throws(() => transitionTrip(cancelled, { status: 'in_progress' }, completedAt), TripDomainError);
  assert.throws(() => transitionTrip(cancelled, { destination: updatedDestination }, completedAt), TripDomainError);

  const inProgress = transitionTrip(initial, { status: 'in_progress' }, startedAt);
  const completed = transitionTrip(inProgress, { status: 'completed' }, completedAt);
  assert.throws(() => transitionTrip(completed, { status: 'cancelled' }, completedAt), TripDomainError);
  assert.throws(() => transitionTrip(completed, { destination: updatedDestination }, completedAt), TripDomainError);
});

test('the local DynamoDB client rejects non-local endpoints and embedded credentials', () => {
  for (const endpoint of ['https://dynamodb.us-east-1.amazonaws.com', 'http://user:pass@127.0.0.1:8000']) {
    assert.throws(() => createTripDocumentClient(endpoint), /local DynamoDB HTTP origin/);
  }
});

test('DynamoDbTripRepository maps connection failures to storage_failure', async (t) => {
  const server = createServer((socket) => socket.destroy());
  server.listen(0, '127.0.0.1');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  await once(server, 'listening');

  const client = createTripDocumentClient(`http://127.0.0.1:${server.address().port}`);
  t.after(() => client.destroy());
  const repository = new DynamoDbTripRepository(client);

  await assert.rejects(
    () => repository.create(newTrip(), createdAt),
    (error) => error instanceof TripRepositoryError && error.code === 'storage_failure',
  );
  await assert.rejects(
    () => repository.findById('trip_001'),
    (error) => error instanceof TripRepositoryError && error.code === 'storage_failure',
  );
});
