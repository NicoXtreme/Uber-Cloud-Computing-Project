import process from 'node:process';
import { createTripDocumentClient } from '../dist/infrastructure/dynamodb.js';
import { DynamoDbTripRepository } from '../dist/infrastructure/dynamodb-trip-repository.js';
import { creationTime, newTrip } from '../test-support/trip.mjs';

const [action, id] = process.argv.slice(2);
const client = createTripDocumentClient();
const repository = new DynamoDbTripRepository(client);

try {
  const trip = action === 'create'
    ? await repository.create(newTrip(id), new Date(creationTime))
    : await repository.findById(id);
  process.stdout.write(JSON.stringify(trip));
} finally {
  client.destroy();
}
