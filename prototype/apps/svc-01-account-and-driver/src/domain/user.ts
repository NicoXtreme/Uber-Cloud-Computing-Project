import { AccountRepositoryError } from './errors.js';

export const userRoles = ['rider', 'driver', 'admin'] as const;
export type UserRole = typeof userRoles[number];

export interface NewUser {
  readonly email: string;
  readonly displayName: string;
  readonly passwordHash: string;
  readonly role: UserRole;
}

export interface User extends NewUser {
  readonly id: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export function normalizeNewUser(input: NewUser): NewUser {
  const email = typeof input.email === 'string' ? input.email.trim().toLowerCase() : '';
  const displayName = typeof input.displayName === 'string' ? input.displayName.trim() : '';
  const passwordHash = typeof input.passwordHash === 'string' ? input.passwordHash : '';
  const role = input.role;
  if (!email.includes('@') || email.length > 320) {
    throw new AccountRepositoryError('validation_failed', 'User email must be a non-empty address.');
  }
  if (displayName.length < 1 || displayName.length > 1000) {
    throw new AccountRepositoryError('validation_failed', 'User display name must be between 1 and 1000 characters.');
  }
  if (passwordHash.length < 1) {
    throw new AccountRepositoryError('validation_failed', 'User password hash cannot be empty.');
  }
  if (!userRoles.includes(role)) {
    throw new AccountRepositoryError('validation_failed', `User role must be one of ${userRoles.join(', ')}.`);
  }
  return { email, displayName, passwordHash, role };
}

export interface UserRepository {
  insert(input: NewUser): Promise<User>;
  findById(id: string): Promise<User | null>;
  findByEmail(email: string): Promise<User | null>;
}
