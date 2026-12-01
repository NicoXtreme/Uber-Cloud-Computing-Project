import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { URL } from 'node:url';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { loadContract } from '../scripts/openapi.mjs';

const load = async (file) => JSON.parse(await readFile(new URL(file, import.meta.url), 'utf8'));
const schema = await load('../events/v1.schema.json');
const valid = await load('../events/examples.json');
const invalid = await load('../events/invalid-examples.json');
const ajv = new Ajv2020({ allErrors: true });
addFormats(ajv);
const validate = ajv.compile(schema);

test('RideRequested uses the same ride tiers as the creation API', async () => {
  const contract = await loadContract('svc-02');
  const body = contract.paths['/v1/ride-requests'].post.requestBody.content['application/json'].schema;
  assert.deepEqual(schema.$defs.RideRequested.properties.serviceType.enum, body.properties.serviceType.enum);
});

for (const type of schema.properties.type.enum) {
  test(`validates the ${type} event fixture`, () => {
    assert.equal(valid[type].type, type);
    assert.ok(validate(valid[type]), ajv.errorsText(validate.errors));
  });
}

for (const [name, event] of Object.entries(invalid)) {
  test(`rejects ${name}`, () => assert.equal(validate(event), false));
}
