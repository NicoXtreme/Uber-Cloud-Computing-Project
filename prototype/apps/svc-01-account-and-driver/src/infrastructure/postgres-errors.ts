import { AccountRepositoryError, type AccountRepositoryErrorCode } from '../domain/errors.js';

interface PostgresError {
  readonly code?: string;
}

function isPostgresError(value: unknown): value is PostgresError {
  return typeof value === 'object' && value !== null && typeof (value as PostgresError).code === 'string';
}

export function translatePostgresError(
  cause: unknown,
  message: string,
  overrides: Partial<Record<string, AccountRepositoryErrorCode>> = {},
): AccountRepositoryError {
  if (isPostgresError(cause) && typeof cause.code === 'string') {
    const mapped = overrides[cause.code] ?? defaultMap[cause.code];
    if (mapped) return new AccountRepositoryError(mapped, message, { cause });
  }
  return new AccountRepositoryError('storage_failure', message, { cause });
}

const defaultMap: Readonly<Record<string, AccountRepositoryErrorCode>> = {
  '23505': 'already_exists',
  '23503': 'invalid_relation',
  '23514': 'validation_failed',
  '22P02': 'validation_failed',
};
