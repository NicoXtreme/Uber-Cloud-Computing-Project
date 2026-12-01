import { randomUUID } from 'node:crypto';
import express, { Router } from 'express';
import type { NextFunction, Request, Response } from 'express';
import { createTripRating, RatingDomainError, resourceId } from '../domain/rating.js';
import type { RatingInput, RatingRole } from '../domain/rating.js';
import { TripRatingRepositoryError } from '../domain/rating-repository.js';
import type { TripRatingRepository } from '../domain/rating-repository.js';
import { TripLookupError } from '../infrastructure/trip-http-client.js';
import type { TripLookup } from '../infrastructure/trip-http-client.js';

export const ratingPath = '/v1/trips';

export type VerifiedPrincipal = Readonly<{ subject: string; role: string }>;

export type RatingRoutesDependencies = Readonly<{
  ratings: TripRatingRepository;
  getTrip: TripLookup;
  verifyBearerToken?: (token: string) => Promise<VerifiedPrincipal | null>;
}>;

const errors = {
  400: ['BAD_REQUEST', 'The request is malformed or a parameter is invalid.'],
  401: ['UNAUTHENTICATED', 'A valid access token is required.'],
  403: ['FORBIDDEN', 'The caller lacks permission for this operation.'],
  404: ['NOT_FOUND', 'The requested trip was not found.'],
  409: ['CONFLICT', 'The trip cannot be rated or this participant already submitted a rating.'],
  422: ['VALIDATION_FAILED', 'The request body failed validation.'],
  500: ['INTERNAL_ERROR', 'An unexpected error occurred.'],
  503: ['SERVICE_UNAVAILABLE', 'A required service is temporarily unavailable.'],
} as const;

type StatusCode = keyof typeof errors;
type ErrorDetail = Readonly<{
  path: string;
  location: 'body' | 'path' | 'query' | 'header';
  code: string;
  message: string;
}>;

export class RatingHttpError extends Error {
  constructor(readonly status: StatusCode, readonly details?: readonly ErrorDetail[]) {
    super(errors[status][1]);
    this.name = 'RatingHttpError';
  }
}

type RatingResponse = Response<unknown, {
  trace: Readonly<{ requestId: string; correlationId: string }>;
  principal: Readonly<{ subject: string; role: RatingRole }>;
  bearerToken: string;
}>;

function invalid(path: string, code: string, message: string): never {
  throw new RatingHttpError(422, [{ path, location: 'body', code, message }]);
}

function readInput(body: unknown): RatingInput {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return invalid('', 'INVALID_TYPE', 'An object is required.');
  }
  const value = body as Record<string, unknown>;
  const unknown = Object.keys(value).find((key) => !['score', 'comment', 'tip'].includes(key));
  if (unknown !== undefined) {
    return invalid(`/${unknown.replaceAll('~', '~0').replaceAll('/', '~1')}`, 'UNEXPECTED_FIELD', 'This field is not accepted.');
  }

  const { score, comment, tip } = value;
  if (score === undefined) return invalid('/score', 'REQUIRED_FIELD', 'A score is required.');
  if (typeof score !== 'number' || !Number.isSafeInteger(score) || score < 1 || score > 5) {
    return invalid('/score', 'OUT_OF_RANGE', 'The score must be an integer between 1 and 5.');
  }
  if (comment !== undefined &&
      (typeof comment !== 'string' || comment.length < 1 || [...comment].length > 1000)) {
    return invalid('/comment', 'INVALID_VALUE', 'The comment must contain 1 to 1000 characters.');
  }
  let validTip: RatingInput['tip'];
  if (tip !== undefined) {
    if (typeof tip !== 'object' || tip === null || Array.isArray(tip)) {
      return invalid('/tip', 'INVALID_TYPE', 'The tip must be an object.');
    }
    const tipValue = tip as Record<string, unknown>;
    if (Object.keys(tipValue).some((key) => !['amountMinor', 'currency'].includes(key))) {
      return invalid('/tip', 'UNEXPECTED_FIELD', 'The tip contains an unexpected field.');
    }
    if (typeof tipValue.amountMinor !== 'number' ||
        !Number.isSafeInteger(tipValue.amountMinor) || tipValue.amountMinor < 0) {
      return invalid('/tip/amountMinor', 'OUT_OF_RANGE', 'The tip amount must be a nonnegative integer.');
    }
    if (typeof tipValue.currency !== 'string' || !/^[A-Z]{3}$/.test(tipValue.currency)) {
      return invalid('/tip/currency', 'INVALID_VALUE', 'The tip currency must be a three-letter uppercase code.');
    }
    validTip = { amountMinor: tipValue.amountMinor, currency: tipValue.currency };
  }
  return {
    score,
    ...(comment === undefined ? {} : { comment }),
    ...(validTip === undefined ? {} : { tip: validTip }),
  };
}

function readUserId(value: unknown): string {
  try {
    return resourceId(value, 'userId');
  } catch {
    throw new RatingHttpError(400, [{
      path: 'userId',
      location: 'path',
      code: 'INVALID_VALUE',
      message: 'A valid user identifier is required.',
    }]);
  }
}

function readHistoryOptions(query: Record<string, unknown>): Readonly<{ limit: number; cursor?: string }> {
  const unexpected = Object.keys(query).find((key) => key !== 'limit' && key !== 'cursor');
  if (unexpected !== undefined) {
    throw new RatingHttpError(400, [{
      path: unexpected,
      location: 'query',
      code: 'UNEXPECTED_PARAMETER',
      message: 'This query parameter is not accepted.',
    }]);
  }
  const rawLimit = query.limit;
  const limit = rawLimit === undefined
    ? 20
    : typeof rawLimit === 'string' && /^\d+$/.test(rawLimit)
      ? Number(rawLimit)
      : Number.NaN;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
    throw new RatingHttpError(400, [{
      path: 'limit',
      location: 'query',
      code: 'INVALID_VALUE',
      message: 'The limit must be an integer between 1 and 100.',
    }]);
  }
  const cursor = query.cursor;
  if (cursor === undefined) return { limit };
  if (typeof cursor !== 'string' || cursor.length < 1 || cursor.length > 2048 ||
      !/^[A-Za-z0-9_-]+$/.test(cursor)) {
    throw new RatingHttpError(400, [{
      path: 'cursor',
      location: 'query',
      code: 'INVALID_VALUE',
      message: 'The cursor must be a valid opaque history cursor.',
    }]);
  }
  return { limit, cursor };
}

function sendError(error: unknown, _request: Request, response: RatingResponse, next: NextFunction): void {
  if (response.headersSent) {
    next(error);
    return;
  }

  let status: StatusCode = 500;
  let details: readonly ErrorDetail[] | undefined;
  if (error instanceof RatingHttpError) {
    status = error.status;
    details = error.details;
  } else if (
    (error instanceof URIError && 'status' in error && error.status === 400) ||
    (error instanceof Error && 'type' in error && typeof error.type === 'string' &&
      ['entity.parse.failed', 'entity.too.large', 'request.aborted', 'request.size.invalid'].includes(error.type))
  ) {
    status = 400;
  } else if (error instanceof RatingDomainError) {
    status = error.code === 'invalid' ? 422 : error.code === 'ineligible' ? 403 : 409;
  } else if (error instanceof TripRatingRepositoryError) {
    status = error.code === 'conflict' ? 409 : error.code === 'invalid_cursor' ? 400 : 500;
  } else if (error instanceof TripLookupError) {
    status = error.code === 'not_found' ? 404 : 503;
  }

  const [code, message] = errors[status];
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

export function createRatingRouter({ ratings, getTrip, verifyBearerToken }: RatingRoutesDependencies) {
  const router = Router();
  const parseJson = express.json({ limit: '16kb', strict: false });

  router.use((request, response: RatingResponse, next) => {
    const supplied = request.get('X-Correlation-ID');
    const invalidTrace = supplied !== undefined && !/^[A-Za-z0-9._-]{1,64}$/.test(supplied);
    const requestId = randomUUID();
    const correlationId = invalidTrace ? randomUUID() : supplied ?? randomUUID();
    response.locals.trace = { requestId, correlationId };
    response.set({
      'X-Request-ID': requestId,
      'X-Correlation-ID': correlationId,
      'Cache-Control': 'no-store',
    });
    if (invalidTrace) {
      next(new RatingHttpError(400, [{
        path: 'X-Correlation-ID',
        location: 'header',
        code: 'INVALID_VALUE',
        message: 'The correlation identifier must contain 1 to 64 allowed characters.',
      }]));
      return;
    }
    next();
  });

  async function authorize(request: Request, response: RatingResponse, next: NextFunction): Promise<void> {
    const token = /^Bearer +([A-Za-z0-9._~+/-]+=*)$/i.exec(request.get('Authorization') ?? '')?.[1];
    if (!token || !verifyBearerToken) throw new RatingHttpError(401);
    const principal = await verifyBearerToken(token);
    if (!principal) throw new RatingHttpError(401);
    let subject: string;
    try {
      subject = resourceId(principal.subject, 'subject');
    } catch {
      throw new RatingHttpError(401);
    }
    if (principal.role !== 'rider' && principal.role !== 'driver') throw new RatingHttpError(403);
    response.locals.principal = { subject, role: principal.role };
    response.locals.bearerToken = token;
    next();
  }

  router.post(
    '/trips/:tripId/ratings',
    authorize,
    (request: Request, _response: Response, next: NextFunction) => {
      if (!request.is('application/json')) {
        next(new RatingHttpError(400));
        return;
      }
      next();
    },
    parseJson,
    async (request: Request<{ tripId: string }>, response: RatingResponse) => {
      let tripId: string;
      try {
        tripId = resourceId(request.params.tripId, 'tripId');
      } catch {
        throw new RatingHttpError(400, [{
          path: 'tripId',
          location: 'path',
          code: 'INVALID_VALUE',
          message: 'A valid trip identifier is required.',
        }]);
      }
      const input = readInput(request.body);
      const trip = await getTrip(tripId, response.locals.bearerToken);
      if (!trip) throw new RatingHttpError(404);
      const rating = createTripRating(
        trip,
        response.locals.principal.subject,
        response.locals.principal.role,
        input,
      );
      const created = await ratings.create(rating);
      response.status(201).json({ id: created.id, tripId: created.tripId, score: created.score });
    },
  );

  router.get(
    '/users/:userId/rating-summary',
    authorize,
    async (request: Request<{ userId: string }>, response: RatingResponse) => {
      const userId = readUserId(request.params.userId);
      response.status(200).json(await ratings.summaryByRecipient(userId));
    },
  );

  router.get(
    '/users/:userId/ratings',
    authorize,
    async (request: Request<{ userId: string }>, response: RatingResponse) => {
      const userId = readUserId(request.params.userId);
      if (userId !== response.locals.principal.subject) throw new RatingHttpError(404);
      const { items, nextCursor } = await ratings.listByRecipient(userId, readHistoryOptions(request.query));
      response.status(200).json({ items, page: { nextCursor } });
    },
  );

  router.use(sendError);
  return router;
}
