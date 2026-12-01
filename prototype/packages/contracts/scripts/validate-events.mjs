import assert from 'node:assert/strict';
import { listFixtures, loadEventRegistry, validateEventWithSchema } from './events.mjs';

const registry = loadEventRegistry();
const validFixtures = listFixtures('valid');
const invalidFixtures = listFixtures('invalid');

assert.ok(validFixtures.length > 0, 'Expected at least one valid event fixture.');
assert.ok(invalidFixtures.length > 0, 'Expected at least one invalid event fixture.');

for (const { name, data } of validFixtures) {
  const result = validateEventWithSchema(registry, data);
  assert.ok(result.valid, `Valid fixture ${name} failed schema validation: ${JSON.stringify(result.errors)}`);
}

for (const { name, data } of invalidFixtures) {
  const result = validateEventWithSchema(registry, data);
  assert.equal(result.valid, false, `Invalid fixture ${name} unexpectedly passed schema validation.`);
}

globalThis.console.log(
  `events: ${registry.validators.size} schemas compiled, ${validFixtures.length} valid and ${invalidFixtures.length} invalid fixtures validated`,
);
