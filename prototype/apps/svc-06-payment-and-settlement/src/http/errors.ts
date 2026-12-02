import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { PaymentRepositoryError } from '../domain/errors.js';

type Trace = Readonly<{ requestId: string; correlationId: string }>;
export type PaymentResponse = Response<unknown, { trace: Trace; principal?: Principal }>;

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

export class PaymentHttpError extends Error {
  constructor(
    readonly status: keyof typeof errors,
    readonly details?: readonly ErrorDetail[],
  ) {
    super(errors[status][1]);
    this.name = 'PaymentHttpError';
  }
}

function isTraceId(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9._-]{1,64}$/.test(value);
}

export function addPaymentTrace(request: Request, response: PaymentResponse, next: NextFunction): void {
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
    next(new PaymentHttpError(400, [{
      path: 'X-Correlation-ID', location: 'header', code: 'INVALID_VALUE',
      message: 'The correlation identifier must contain 1 to 64 allowed characters.',
    }]));
    return;
  }
  next();
}

function classify(error: unknown): PaymentHttpError {
  if (error instanceof PaymentHttpError) return error;
  if (error instanceof PaymentRepositoryError) {
    switch (error.code) {
      case 'already_exists': return new PaymentHttpError(409);
      case 'not_found': return new PaymentHttpError(404);
      case 'invalid_relation': return new PaymentHttpError(409);
      case 'validation_failed': return new PaymentHttpError(422);
      case 'storage_failure': return new PaymentHttpError(503);
    }
  }
  return new PaymentHttpError(500);
}

export function sendPaymentError(
  error: unknown,
  _request: Request,
  response: PaymentResponse,
  next: NextFunction,
): void {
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
