import { PaymentRepositoryError, type PaymentRepositoryErrorCode } from '../domain/errors.js';

interface PostgresError {
  readonly code?: string;
}

function isPostgresError(value: unknown): value is PostgresError {
  return typeof value === 'object' && value !== null && typeof (value as PostgresError).code === 'string';
}

export function translatePostgresError(
  cause: unknown,
  message: string,
  overrides: Partial<Record<string, PaymentRepositoryErrorCode>> = {},
): PaymentRepositoryError {
  if (isPostgresError(cause) && typeof cause.code === 'string') {
    const mapped = overrides[cause.code] ?? defaultMap[cause.code];
    if (mapped) return new PaymentRepositoryError(mapped, message, { cause });
  }
  return new PaymentRepositoryError('storage_failure', message, { cause });
}

const defaultMap: Readonly<Record<string, PaymentRepositoryErrorCode>> = {
  '23505': 'already_exists',
  '23503': 'invalid_relation',
  '23514': 'validation_failed',
  '22P02': 'validation_failed',
};
