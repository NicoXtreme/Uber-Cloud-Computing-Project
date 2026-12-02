import { randomUUID } from 'node:crypto';
import { AccountRepositoryError } from '../dist/domain/errors.js';
import { normalizeNewUser } from '../dist/domain/user.js';

export function createInMemoryUsers() {
  const byId = new Map();
  const byEmail = new Map();
  return {
    async insert(input) {
      const normalized = normalizeNewUser(input);
      if (byEmail.has(normalized.email)) {
        throw new AccountRepositoryError('already_exists', 'The user email is already registered.');
      }
      const now = new Date().toISOString();
      const user = { id: randomUUID(), ...normalized, createdAt: now, updatedAt: now };
      byId.set(user.id, user);
      byEmail.set(user.email, user);
      return user;
    },
    async findById(id) {
      return byId.get(id) ?? null;
    },
    async findByEmail(email) {
      return byEmail.get(typeof email === 'string' ? email.trim().toLowerCase() : '') ?? null;
    },
  };
}

export function createTokenConfig(overrides = {}) {
  return {
    secret: 'test-secret-'.padEnd(32, 'x'),
    issuer: 'svc-01-test',
    accessTtlSeconds: 60,
    refreshTtlSeconds: 600,
    ...overrides,
  };
}
