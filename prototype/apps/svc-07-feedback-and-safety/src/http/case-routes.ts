import { randomUUID } from 'node:crypto';
import express, { Router } from 'express';
import type { NextFunction, Request, Response } from 'express';
import {
  assertTripParticipant,
  CaseDomainError,
  createSafetyIncident,
  createSupportTicket,
  transitionSafetyIncident,
  transitionSupportTicket,
  validateCaseText,
} from '../domain/case.js';
import type {
  ReporterRole,
  SafetyIncident,
  SafetyIncidentStatus,
  SupportTicket,
  SupportTicketStatus,
} from '../domain/case.js';
import { CaseRepositoryError } from '../domain/case-repository.js';
import type { CaseRepository } from '../domain/case-repository.js';
import { TripLookupError } from '../infrastructure/trip-http-client.js';
import type { TripLookup } from '../infrastructure/trip-http-client.js';
import { authenticateBearer, AuthenticationError } from './auth.js';
import type { BearerTokenVerifier } from './auth.js';

type StatusCode = 400 | 401 | 403 | 404 | 409 | 422 | 500 | 503;
type ErrorDetail = Readonly<{
  path: string;
  location: 'body' | 'path' | 'header';
  code: string;
  message: string;
}>;
type CaseResponse = Response<unknown, {
  trace: Readonly<{ requestId: string; correlationId: string }>;
  principal: Readonly<{ subject: string; role: string }>;
  bearerToken: string;
}>;

const errors: Record<StatusCode, readonly [string, string]> = {
  400: ['BAD_REQUEST', 'The request is malformed or a parameter is invalid.'],
  401: ['UNAUTHENTICATED', 'A valid access token is required.'],
  403: ['FORBIDDEN', 'The caller lacks permission for this operation.'],
  404: ['NOT_FOUND', 'The requested case was not found.'],
  409: ['CONFLICT', 'The case cannot transition from its current state.'],
  422: ['VALIDATION_FAILED', 'The request body failed validation.'],
  500: ['INTERNAL_ERROR', 'An unexpected error occurred.'],
  503: ['SERVICE_UNAVAILABLE', 'A required service is temporarily unavailable.'],
};

export class CaseHttpError extends Error {
  constructor(readonly status: StatusCode, readonly details?: readonly ErrorDetail[]) {
    super(errors[status][1]);
    this.name = 'CaseHttpError';
  }
}

export type CaseRoutesDependencies = Readonly<{
  cases: CaseRepository;
  getTrip: TripLookup;
  verifyBearerToken?: BearerTokenVerifier;
}>;

function invalid(path: string, code: string, message: string): never {
  throw new CaseHttpError(422, [{ path, location: 'body', code, message }]);
}

function readCaseInput(body: unknown, allowed: readonly string[]): Record<string, unknown> {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return invalid('', 'INVALID_TYPE', 'An object is required.');
  }
  const value = body as Record<string, unknown>;
  const unknown = Object.keys(value).find((key) => !allowed.includes(key));
  if (unknown !== undefined) {
    return invalid(`/${unknown.replaceAll('~', '~0').replaceAll('/', '~1')}`, 'UNEXPECTED_FIELD', 'This field is not accepted.');
  }
  return value;
}

function readText(value: unknown, path: string): string {
  try {
    return validateCaseText(value, 'value');
  } catch (error) {
    if (!(error instanceof CaseDomainError)) throw error;
    return invalid(path, 'INVALID_VALUE', 'The value must contain 1 to 1000 safe characters.');
  }
}

function readResourceId(value: unknown, path: string, location: 'body' | 'path' = 'path'): string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(value)) {
    throw new CaseHttpError(location === 'body' ? 422 : 400, [{
      path,
      location,
      code: 'INVALID_VALUE',
      message: 'A valid resource identifier is required.',
    }]);
  }
  return value;
}

function readCreateIncident(body: unknown): Readonly<{ tripId: string; category: string; description: string }> {
  const value = readCaseInput(body, ['tripId', 'category', 'description']);
  return {
    tripId: readResourceId(value.tripId, '/tripId', 'body'),
    category: readText(value.category, '/category'),
    description: readText(value.description, '/description'),
  };
}

function readCreateTicket(body: unknown): Readonly<{ tripId?: string; category: string; description: string }> {
  const value = readCaseInput(body, ['tripId', 'category', 'description']);
  return {
    ...(value.tripId === undefined ? {} : { tripId: readResourceId(value.tripId, '/tripId', 'body') }),
    category: readText(value.category, '/category'),
    description: readText(value.description, '/description'),
  };
}

function readIncidentUpdate(body: unknown): Readonly<{
  status: Exclude<SafetyIncidentStatus, 'open'>;
  assigneeId?: string;
}> {
  const value = readCaseInput(body, ['status', 'assigneeId']);
  if (value.status !== 'assigned' && value.status !== 'escalated' && value.status !== 'resolved') {
    return invalid('/status', 'INVALID_VALUE', 'The incident status is not allowed.');
  }
  return {
    status: value.status,
    ...(value.assigneeId === undefined ? {} : { assigneeId: readResourceId(value.assigneeId, '/assigneeId', 'body') }),
  };
}

function readTicketUpdate(body: unknown): Readonly<{
  status: Exclude<SupportTicketStatus, 'open'>;
  assigneeId?: string;
}> {
  const value = readCaseInput(body, ['status', 'assigneeId']);
  if (value.status !== 'in_progress' && value.status !== 'resolved') {
    return invalid('/status', 'INVALID_VALUE', 'The support ticket status is not allowed.');
  }
  return {
    status: value.status,
    ...(value.assigneeId === undefined ? {} : { assigneeId: readResourceId(value.assigneeId, '/assigneeId', 'body') }),
  };
}

function readReporterRole(role: string): ReporterRole {
  if (role !== 'rider' && role !== 'driver') throw new CaseHttpError(403);
  return role;
}

function sendError(error: unknown, _request: Request, response: CaseResponse, next: NextFunction): void {
  if (response.headersSent) {
    next(error);
    return;
  }

  let status: StatusCode = 500;
  let details: readonly ErrorDetail[] | undefined;
  if (error instanceof CaseHttpError) {
    status = error.status;
    details = error.details;
  } else if (error instanceof AuthenticationError) {
    status = error.code === 'unauthenticated' ? 401 : 403;
  } else if (
    (error instanceof URIError && 'status' in error && error.status === 400) ||
    (error instanceof Error && 'type' in error && typeof error.type === 'string' &&
      ['entity.parse.failed', 'entity.too.large', 'request.aborted', 'request.size.invalid'].includes(error.type))
  ) {
    status = 400;
  } else if (error instanceof CaseDomainError) {
    status = error.code === 'invalid' ? 422 : error.code === 'ineligible' ? 403 : 409;
  } else if (error instanceof CaseRepositoryError) {
    status = error.code === 'conflict' ? 409 : 500;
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

function authorize(
  verifyBearerToken: BearerTokenVerifier | undefined,
  allowedRoles: readonly string[],
) {
  return async (request: Request, response: CaseResponse, next: NextFunction): Promise<void> => {
    const identity = await authenticateBearer(request.get('Authorization'), verifyBearerToken);
    if (!allowedRoles.includes(identity.principal.role)) throw new CaseHttpError(403);
    response.locals.principal = identity.principal;
    response.locals.bearerToken = identity.bearerToken;
    next();
  };
}

function requireJson(request: Request, _response: Response, next: NextFunction): void {
  if (!request.is('application/json')) {
    next(new CaseHttpError(400));
    return;
  }
  next();
}

function incidentResponse(incident: SafetyIncident) {
  return {
    id: incident.id,
    tripId: incident.tripId,
    category: incident.category,
    status: incident.status,
  };
}

function ticketResponse(ticket: SupportTicket) {
  return {
    id: ticket.id,
    ...(ticket.tripId === undefined ? {} : { tripId: ticket.tripId }),
    category: ticket.category,
    status: ticket.status,
  };
}

export function createCaseRouter({ cases, getTrip, verifyBearerToken }: CaseRoutesDependencies) {
  const router = Router();
  const parseJson = express.json({ limit: '16kb', strict: false });
  const userRoles = ['rider', 'driver'];
  const readerRoles = ['rider', 'driver', 'agent'];
  const agentRoles = ['agent'];

  router.use((request, response: CaseResponse, next) => {
    const supplied = request.get('X-Correlation-ID');
    const invalidTrace = supplied !== undefined && !/^[A-Za-z0-9._-]{1,64}$/.test(supplied);
    response.locals.trace = {
      requestId: randomUUID(),
      correlationId: invalidTrace ? randomUUID() : supplied ?? randomUUID(),
    };
    response.set({
      'X-Request-ID': response.locals.trace.requestId,
      'X-Correlation-ID': response.locals.trace.correlationId,
      'Cache-Control': 'no-store',
    });
    if (invalidTrace) {
      next(new CaseHttpError(400, [{
        path: 'X-Correlation-ID',
        location: 'header',
        code: 'INVALID_VALUE',
        message: 'The correlation identifier must contain 1 to 64 allowed characters.',
      }]));
      return;
    }
    next();
  });

  router.post(
    '/incidents',
    authorize(verifyBearerToken, userRoles),
    requireJson,
    parseJson,
    async (request: Request, response: CaseResponse) => {
      const input = readCreateIncident(request.body);
      const trip = await getTrip(input.tripId, response.locals.bearerToken);
      if (!trip) throw new CaseHttpError(404);
      const reporterRole = readReporterRole(response.locals.principal.role);
      const incident = createSafetyIncident(
        trip,
        response.locals.principal.subject,
        reporterRole,
        input,
      );
      response.status(201).json(incidentResponse(await cases.createIncident(incident)));
    },
  );

  router.get(
    '/incidents/:id',
    authorize(verifyBearerToken, readerRoles),
    async (request: Request<{ id: string }>, response: CaseResponse) => {
      const id = readResourceId(request.params.id, 'id');
      const incident = await cases.getIncident(id);
      if (!incident) throw new CaseHttpError(404);
      if (response.locals.principal.role !== 'agent' &&
          incident.reporterId !== response.locals.principal.subject) {
        throw new CaseHttpError(404);
      }
      response.status(200).json(incidentResponse(incident));
    },
  );

  router.patch(
    '/agent/incidents/:id',
    authorize(verifyBearerToken, agentRoles),
    requireJson,
    parseJson,
    async (request: Request<{ id: string }>, response: CaseResponse) => {
      const id = readResourceId(request.params.id, 'id');
      const input = readIncidentUpdate(request.body);
      const incident = await cases.getIncident(id);
      if (!incident) throw new CaseHttpError(404);
      const updated = transitionSafetyIncident(
        incident,
        input.status,
        response.locals.principal.subject,
        input.assigneeId,
      );
      response.status(200).json(incidentResponse(await cases.updateIncident(updated, incident.status)));
    },
  );

  router.post(
    '/support-tickets',
    authorize(verifyBearerToken, userRoles),
    requireJson,
    parseJson,
    async (request: Request, response: CaseResponse) => {
      const input = readCreateTicket(request.body);
      const reporterRole = readReporterRole(response.locals.principal.role);
      if (input.tripId !== undefined) {
        const trip = await getTrip(input.tripId, response.locals.bearerToken);
        if (!trip) throw new CaseHttpError(404);
        assertTripParticipant(trip, response.locals.principal.subject, reporterRole);
      }
      const ticket = createSupportTicket(
        response.locals.principal.subject,
        reporterRole,
        input,
      );
      response.status(201).json(ticketResponse(await cases.createSupportTicket(ticket)));
    },
  );

  router.get(
    '/support-tickets/:id',
    authorize(verifyBearerToken, readerRoles),
    async (request: Request<{ id: string }>, response: CaseResponse) => {
      const id = readResourceId(request.params.id, 'id');
      const ticket = await cases.getSupportTicket(id);
      if (!ticket) throw new CaseHttpError(404);
      if (response.locals.principal.role !== 'agent' &&
          ticket.reporterId !== response.locals.principal.subject) {
        throw new CaseHttpError(404);
      }
      response.status(200).json(ticketResponse(ticket));
    },
  );

  router.patch(
    '/agent/support-tickets/:id',
    authorize(verifyBearerToken, agentRoles),
    requireJson,
    parseJson,
    async (request: Request<{ id: string }>, response: CaseResponse) => {
      const id = readResourceId(request.params.id, 'id');
      const input = readTicketUpdate(request.body);
      const ticket = await cases.getSupportTicket(id);
      if (!ticket) throw new CaseHttpError(404);
      const updated = transitionSupportTicket(
        ticket,
        input.status,
        response.locals.principal.subject,
        input.assigneeId,
      );
      response.status(200).json(ticketResponse(await cases.updateSupportTicket(updated, ticket.status)));
    },
  );

  router.use(sendError);
  return router;
}
