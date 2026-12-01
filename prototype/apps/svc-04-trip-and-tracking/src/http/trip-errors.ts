import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { TripDomainError } from '../domain/trip.js';
import { TripRepositoryError } from '../domain/trip-repository.js';

export type VerifiedPrincipal = Readonly<{
  subject: string;
  role: string;
}>;

type Trace = Readonly<{
  requestId: string;
  correlationId: string;
}>;

export type TripResponse = Response<
  unknown,
  {
    trace: Trace;
    principal: VerifiedPrincipal;
    storageFailureStatus?: 503;
  }
>;

type ErrorDetail = Readonly<{
  path: string;
  location: 'body' | 'path' | 'query' | 'header';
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

export class TripHttpError extends Error {
  constructor(
    readonly status: keyof typeof errors,
    readonly details?: readonly ErrorDetail[],
  ) {
    super(errors[status][1]);
    this.name = 'TripHttpError';
  }
}

export function isTraceId(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9._-]{1,64}$/.test(value);
}

export function addTripTrace(request: Request, response: TripResponse, next: NextFunction): void {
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
    next(new TripHttpError(400, [{
      path: 'X-Correlation-ID',
      location: 'header',
      code: 'INVALID_VALUE',
      message: 'The correlation identifier must contain 1 to 64 allowed characters.',
    }]));
    return;
  }
  next();
}

const jsonErrorTypes = new Set([
  'entity.parse.failed',
  'entity.too.large',
  'request.aborted',
  'request.size.invalid',
  'encoding.unsupported',
  'charset.unsupported',
]);

function classify(error: unknown, storageFailureStatus: 500 | 503): TripHttpError {
  if (error instanceof TripHttpError) return error;
  if (
    (error instanceof URIError && 'status' in error && error.status === 400) ||
    (error instanceof Error && 'type' in error && typeof error.type === 'string' && jsonErrorTypes.has(error.type))
  ) {
    return new TripHttpError(400);
  }
  if (error instanceof TripDomainError && error.code === 'invalid_transition') {
    return new TripHttpError(409);
  }
  if (error instanceof TripDomainError && error.code === 'invalid_trip') {
    return new TripHttpError(400);
  }
  if (error instanceof TripRepositoryError) {
    switch (error.code) {
      case 'not_found':
        return new TripHttpError(404);
      case 'conflict':
      case 'already_exists':
        return new TripHttpError(409);
      case 'storage_failure':
        return new TripHttpError(storageFailureStatus);
    }
  }
  return new TripHttpError(500);
}

export function sendTripError(
  error: unknown,
  _request: Request,
  response: TripResponse,
  next: NextFunction,
): void {
  if (response.headersSent) {
    next(error);
    return;
  }

  const { status, details, message } = classify(error, response.locals.storageFailureStatus ?? 500);
  const code = errors[status][0];
  if (status === 401) response.set('WWW-Authenticate', 'Bearer');
  response.status(status).json({
    error: {
      status,
      code,
      message,
      ...response.locals.trace,
      ...(details ? { details } : {}),
    },
  });
}
