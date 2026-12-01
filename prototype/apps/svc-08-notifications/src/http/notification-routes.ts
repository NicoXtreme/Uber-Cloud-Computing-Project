import { randomUUID } from 'node:crypto';
import express, { Router } from 'express';
import type { NextFunction, Request, Response } from 'express';
import { notificationChannels, NotificationError, resourceId } from '../domain/notifications.js';
import type { DynamoDbMessageLogRepository } from '../infrastructure/message-log-repository.js';
import type { DynamoDbNotificationPreferencesRepository } from '../infrastructure/notification-preferences-repository.js';

export type NotificationRoutesDependencies = Readonly<{
  preferences: Pick<DynamoDbNotificationPreferencesRepository, 'get' | 'save'>;
  logs: Pick<DynamoDbMessageLogRepository, 'list'>;
  verifyBearerToken?: (token: string) => Promise<{ userId: string } | null>;
}>;

const errors = {
  400: ['BAD_REQUEST', 'The request is malformed or a parameter is invalid.'],
  401: ['UNAUTHENTICATED', 'A valid access token is required.'],
  404: ['NOT_FOUND', 'The requested resource was not found.'],
  409: ['CONFLICT', 'The request conflicts with the current resource state.'],
  422: ['VALIDATION_FAILED', 'The request body failed validation.'],
  500: ['INTERNAL_ERROR', 'An unexpected error occurred.'],
} as const;

class HttpError extends Error {
  constructor(readonly status: keyof typeof errors) {
    super(errors[status][1]);
  }
}

const malformedBodyTypes = new Set([
  'entity.parse.failed', 'entity.too.large', 'request.aborted', 'request.size.invalid',
  'encoding.unsupported', 'charset.unsupported',
]);

function sendError(error: unknown, _request: Request, response: Response, next: NextFunction) {
  if (response.headersSent) {
    next(error);
    return;
  }

  let status: keyof typeof errors = 500;
  if (error instanceof HttpError) status = error.status;
  if ((error instanceof NotificationError && error.code === 'invalid') ||
      (error instanceof URIError && 'status' in error && error.status === 400) ||
      (error instanceof Error && 'type' in error && typeof error.type === 'string' && malformedBodyTypes.has(error.type))) {
    status = 400;
  }
  const [code, message] = errors[status];
  const details = status === 422 ? [{
    path: '', location: 'body', code: 'INVALID_VALUE', message: 'Each channel must have a boolean value.',
  }] : undefined;
  if (status === 401) response.set('WWW-Authenticate', 'Bearer');
  response.status(status).json({ error: { status, code, message, ...response.locals.trace, ...(details && { details }) } });
}

export function createNotificationRouter({ preferences, logs, verifyBearerToken }: NotificationRoutesDependencies) {
  const router = Router({ caseSensitive: true, strict: true });
  const preferencesPath = '/:userId/notification-preferences';
  const historyPath = '/:userId/notifications';

  router.use((request, response, next) => {
    const supplied = request.get('X-Correlation-ID');
    const invalid = supplied !== undefined && !/^[A-Za-z0-9._-]{1,64}$/.test(supplied);
    const requestId = randomUUID();
    const correlationId = invalid ? randomUUID() : (supplied ?? randomUUID());
    response.locals.trace = { requestId, correlationId };
    response.set({ 'X-Request-ID': requestId, 'X-Correlation-ID': correlationId, 'Cache-Control': 'no-store' });
    next(invalid ? new HttpError(400) : undefined);
  });

  async function authorize(request: Request, response: Response, next: NextFunction) {
    const token = /^Bearer +([A-Za-z0-9._~+/-]+=*)$/i.exec(request.get('Authorization') ?? '')?.[1];
    const principal = token && verifyBearerToken ? await verifyBearerToken(token) : null;
    if (!principal) throw new HttpError(401);

    const requestedId = resourceId(request.params.userId);
    if (requestedId !== principal.userId) throw new HttpError(404);
    response.locals.access = { recipientId: principal.userId };
    next();
  }

  router.get(preferencesPath, authorize, async (_request, response) => {
    response.json(notificationChannels(await preferences.get(response.locals.access)));
  });

  router.put(preferencesPath, authorize, express.json({ limit: '16kb', strict: false }), async (request, response) => {
    const body: unknown = request.body;
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(422);
    let channels;
    try {
      channels = notificationChannels(body as Record<string, unknown>);
    } catch (error) {
      if (error instanceof NotificationError && error.code === 'invalid') throw new HttpError(422);
      throw error;
    }

    const access = response.locals.access;
    const current = await preferences.get(access);
    const saved = await preferences.save(access, channels, current.revision).catch((error: unknown) => {
      if (error instanceof NotificationError && error.code === 'conflict') throw new HttpError(409);
      throw error;
    });
    response.json(notificationChannels(saved));
  });

  router.get(historyPath, authorize, async (request, response) => {
    const { limit, cursor } = request.query;
    if ((limit !== undefined && (typeof limit !== 'string' || !/^\d+$/.test(limit))) ||
        (cursor !== undefined && (typeof cursor !== 'string' || !cursor.length || cursor.length > 2048))) {
      throw new HttpError(400);
    }

    const result = await logs.list(response.locals.access, {
      ...(limit !== undefined && { limit: Number(limit) }),
      ...(cursor !== undefined && { cursor }),
    });
    response.json({
      items: result.items.map(({ id, channel, status, createdAt }) => ({ id, channel, status, createdAt })),
      page: { nextCursor: result.nextCursor },
    });
  });

  router.use(sendError);
  return router;
}
