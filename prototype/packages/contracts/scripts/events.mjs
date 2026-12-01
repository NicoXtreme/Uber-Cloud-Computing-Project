import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath, URL } from 'node:url';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';

const eventsRoot = new URL('../events/', import.meta.url);
const schemasRoot = new URL('schemas/', eventsRoot);
const fixturesRoot = new URL('fixtures/', eventsRoot);

const domainDirectories = Object.freeze(['trips', 'payments', 'safety']);

function readJson(url) {
  return JSON.parse(readFileSync(fileURLToPath(url), 'utf8'));
}

export function loadEventRegistry() {
  const ajv = new Ajv2020({ allErrors: true });
  addFormats(ajv);

  ajv.addSchema(readJson(new URL('common.schema.json', schemasRoot)));
  ajv.addSchema(readJson(new URL('envelope.schema.json', schemasRoot)));

  const validators = new Map();
  for (const domain of domainDirectories) {
    const dirUrl = new URL(`${domain}/`, schemasRoot);
    const files = readdirSync(fileURLToPath(dirUrl)).filter((name) => name.endsWith('.schema.json')).sort();
    for (const file of files) {
      const schema = readJson(new URL(file, dirUrl));
      const eventType = file.replace(/\.schema\.json$/, '');
      ajv.addSchema(schema);
      validators.set(eventType, ajv.getSchema(schema.$id));
    }
  }

  return { ajv, validators };
}

export function validateEventWithSchema(registry, event) {
  if (typeof event !== 'object' || event === null || Array.isArray(event)) {
    return { valid: false, errors: [{ message: 'Event must be a JSON object.' }] };
  }
  const validate = typeof event.eventType === 'string' ? registry.validators.get(event.eventType) : undefined;
  if (!validate) {
    return {
      valid: false,
      errors: [{ message: `No schema registered for eventType "${String(event.eventType)}".` }],
    };
  }
  const valid = Boolean(validate(event));
  return { valid, errors: validate.errors ?? [] };
}

export function listFixtures(kind) {
  const dirUrl = new URL(`${kind}/`, fixturesRoot);
  return readdirSync(fileURLToPath(dirUrl))
    .filter((name) => name.endsWith('.json'))
    .sort()
    .map((name) => ({
      name,
      data: readJson(new URL(name, dirUrl)),
    }));
}
