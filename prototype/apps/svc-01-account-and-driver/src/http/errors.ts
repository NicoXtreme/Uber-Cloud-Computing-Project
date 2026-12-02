import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { AccountRepositoryError } from '../domain/errors.js';

type Trace = Readonly<{ requestId: string; correlationId: string }>;
export type AccountResponse = Response<unknown, { trace: Trace; principal?: Principal }>;

export type Principal = Readonly<{ subject: string; role: string }>;

export type ErrorDetail = Readonly<{
  path: string;
  location: 'body' | 'path' | 'header';
  code: string;
  message: string;
}>;

const errors = {
  400: ['BAD_REQUEST', 'The request is malformed or a parameter is invalid.'],
  401: ['UNAUTHENTICATED', 'A valid access token is required.'],
  403: ['FORBIDDEN', 'The caller lacks permission for this operation.'],
  404: ['NOT_FOUND', 'The requested resource was not found.'],
  409: ['CONFLICT', 'The request conflicts with the current resource state.'],
  422: ['VALIDATION_FAILED', 'The request body failed validation.'],
  500: ['INTERNAL_ERROR', 'An unexpected error occurred.'],
  503: ['SERVICE_UNAVAILABLE', 'A required service is temporarily unavailable.'],
} as const;

export class AccountHttpError extends Error {
  constructor(
    readonly status: keyof typeof errors,
    readonly details?: readonly ErrorDetail[],
  ) {
    super(errors[status][1]);
    this.name = 'AccountHttpError';
  }
}

function isTraceId(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9._-]{1,64}$/.test(value);
}

export function addAccountTrace(request: Request, response: AccountResponse, next: NextFunction): void {
  const requestId = randomUUID();
  const supplied = request.get('X-Correlation-ID');
  const invalid = supplied !== undefined && !isTraceId(supplied);
  const correlationId = invalid ? randomUUID() : (supplied ?? randomUUID());
  response.locals.trace = { requestId, correlationId };
  response.set({
    'X-Request-ID': requestId,
    'X-Correlation-ID': correlationId,
    'Cache-Control': 'no-store',
  });
  if (invalid) {
    next(new AccountHttpError(400, [{
      path: 'X-Correlation-ID', location: 'header', code: 'INVALID_VALUE',
      message: 'The correlation identifier must contain 1 to 64 allowed characters.',
    }]));
    return;
  }
  next();
}

const jsonErrorTypes = new Set([
  'entity.parse.failed', 'entity.too.large', 'request.aborted', 'request.size.invalid',
  'encoding.unsupported', 'charset.unsupported',
]);

function classify(error: unknown): AccountHttpError {
  if (error instanceof AccountHttpError) return error;
  if ((error instanceof URIError && 'status' in error && error.status === 400) ||
      (error instanceof Error && 'type' in error && typeof error.type === 'string' && jsonErrorTypes.has(error.type))) {
    return new AccountHttpError(400);
  }
  if (error instanceof AccountRepositoryError) {
    switch (error.code) {
      case 'already_exists': return new AccountHttpError(409);
      case 'not_found': return new AccountHttpError(404);
      case 'invalid_relation': return new AccountHttpError(409);
      case 'validation_failed': return new AccountHttpError(422);
      case 'storage_failure': return new AccountHttpError(503);
    }
  }
  return new AccountHttpError(500);
}

export function sendAccountError(error: unknown, _request: Request, response: AccountResponse, next: NextFunction): void {
  if (response.headersSent) {
    next(error);
    return;
  }
  const classified = classify(error);
  const { status, details, message } = classified;
  const [code] = errors[status];
  if (status === 401) response.set('WWW-Authenticate', 'Bearer');
  response.status(status).json({
    error: { status, code, message, ...response.locals.trace, ...(details ? { details } : {}) },
  });
}
