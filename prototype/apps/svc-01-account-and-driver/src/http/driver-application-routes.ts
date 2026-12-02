import { json, Router } from 'express';
import type { NextFunction, Request } from 'express';
import { AccountRepositoryError } from '../domain/errors.js';
import {
  decisionStatuses,
  isTerminalStatus,
  type DecisionStatus,
  type DriverApplication,
  type DriverApplicationRepository,
} from '../domain/driver-application.js';
import type { DriverRepository } from '../domain/driver.js';
import type { UserRole } from '../domain/user.js';
import type { VehicleRepository } from '../domain/vehicle.js';
import { requireAccessToken, requireRole } from '../auth/middleware.js';
import type { TokenConfig } from '../auth/jwt.js';
import { AccountHttpError, type AccountResponse, type ErrorDetail } from './errors.js';

export const driverApplicationPath = '/v1';

export interface DriverApplicationRoutesDependencies {
  readonly applications: DriverApplicationRepository;
  readonly drivers: DriverRepository;
  readonly vehicles: VehicleRepository;
  readonly tokens: TokenConfig;
}

type ApplicationBody = {
  identityReference?: unknown;
  licenseReference?: unknown;
  vehicleId?: unknown;
};
type DocumentsBody = { documentReferences?: unknown };
type DecisionBody = { decision?: unknown; reason?: unknown };

const resourceIdPattern = /^[A-Za-z0-9_-]+$/;

function requireJson(request: Request, _response: AccountResponse, next: NextFunction): void {
  if (!request.is('application/json')) throw new AccountHttpError(400);
  next();
}

function validationError(details: readonly ErrorDetail[]): never {
  throw new AccountHttpError(422, details);
}

function expect(value: unknown, path: string, check: (v: unknown) => boolean, message: string): void {
  if (!check(value)) {
    validationError([{ path, location: 'body', code: 'INVALID_VALUE', message }]);
  }
}

function isResourceId(value: unknown): value is string {
  return typeof value === 'string' && value.length >= 1 && value.length <= 128 && resourceIdPattern.test(value);
}

function isDecision(value: unknown): value is DecisionStatus {
  return typeof value === 'string' && (decisionStatuses as readonly string[]).includes(value);
}

function isReason(value: unknown): value is string {
  return typeof value === 'string' && value.length >= 1 && value.length <= 1000;
}

function renderApplication(application: DriverApplication) {
  return { id: application.id, driverId: application.driverId, status: application.status };
}

export function createDriverApplicationRouter(deps: DriverApplicationRoutesDependencies): Router {
  const { applications, drivers, vehicles, tokens } = deps;
  const router = Router();
  const parseJson = json({ limit: '16kb', strict: false });

  router.post(
    '/drivers/applications',
    requireAccessToken(tokens),
    requireRole('driver'),
    requireJson,
    parseJson,
    async (request: Request, response: AccountResponse) => {
      const body = (request.body ?? {}) as ApplicationBody;
      expect(body.identityReference, 'identityReference', isResourceId, 'A resource id is required.');
      expect(body.licenseReference, 'licenseReference', isResourceId, 'A resource id is required.');
      expect(body.vehicleId, 'vehicleId', isResourceId, 'A resource id is required.');

      const principal = response.locals.principal!;
      let driver = await drivers.findByUserId(principal.subject);
      if (!driver) {
        try {
          driver = await drivers.insert({ userId: principal.subject });
        } catch (error) {
          if (error instanceof AccountRepositoryError && error.code === 'invalid_relation') {
            throw new AccountHttpError(403);
          }
          throw error;
        }
      }

      const vehicle = await vehicles.findById(body.vehicleId as string);
      if (!vehicle) {
        validationError([{
          path: 'vehicleId',
          location: 'body',
          code: 'UNKNOWN_REFERENCE',
          message: 'The referenced vehicle does not exist.',
        }]);
      }
      if (vehicle.driverId !== driver.id) {
        throw new AccountHttpError(403);
      }

      const active = await applications.findActiveByDriverId(driver.id);
      if (active) {
        throw new AccountHttpError(409);
      }

      try {
        const created = await applications.insert({
          driverId: driver.id,
          vehicleId: body.vehicleId as string,
          identityReference: body.identityReference as string,
          licenseReference: body.licenseReference as string,
        });
        response.status(201).json(renderApplication(created));
      } catch (error) {
        if (error instanceof AccountRepositoryError && error.code === 'already_exists') {
          throw new AccountHttpError(409);
        }
        if (error instanceof AccountRepositoryError && error.code === 'invalid_relation') {
          throw new AccountHttpError(409);
        }
        throw error;
      }
    },
  );

  router.post(
    '/drivers/applications/:id/documents',
    requireAccessToken(tokens),
    requireRole('driver'),
    requireJson,
    parseJson,
    async (request: Request, response: AccountResponse) => {
      const body = (request.body ?? {}) as DocumentsBody;
      if (!Array.isArray(body.documentReferences) || body.documentReferences.length === 0) {
        validationError([{
          path: 'documentReferences',
          location: 'body',
          code: 'INVALID_VALUE',
          message: 'At least one document reference is required.',
        }]);
      }
      body.documentReferences.forEach((value, index) => {
        if (!isResourceId(value)) {
          validationError([{
            path: `documentReferences[${index}]`,
            location: 'body',
            code: 'INVALID_VALUE',
            message: 'A resource id is required.',
          }]);
        }
      });

      const principal = response.locals.principal!;
      const existing = await applications.findById(String(request.params.id));
      if (!existing) throw new AccountHttpError(404);
      const owningDriver = await drivers.findById(existing.driverId);
      if (!owningDriver || owningDriver.userId !== principal.subject) {
        throw new AccountHttpError(403);
      }
      if (isTerminalStatus(existing.status)) {
        throw new AccountHttpError(409);
      }

      try {
        const updated = await applications.replaceDocuments(
          String(request.params.id),
          body.documentReferences as readonly string[],
        );
        response.status(200).json(renderApplication(updated));
      } catch (error) {
        if (error instanceof AccountRepositoryError && error.code === 'not_found') {
          throw new AccountHttpError(409);
        }
        throw error;
      }
    },
  );

  router.get(
    '/drivers/applications/:id',
    requireAccessToken(tokens),
    async (request: Request, response: AccountResponse) => {
      const principal = response.locals.principal!;
      const existing = await applications.findById(String(request.params.id));
      if (!existing) throw new AccountHttpError(404);
      if ((principal.role as UserRole) !== 'admin') {
        const owningDriver = await drivers.findById(existing.driverId);
        if (!owningDriver || owningDriver.userId !== principal.subject) {
          throw new AccountHttpError(403);
        }
      }
      response.status(200).json(renderApplication(existing));
    },
  );

  router.put(
    '/admin/drivers/applications/:id/decision',
    requireAccessToken(tokens),
    requireRole('admin'),
    requireJson,
    parseJson,
    async (request: Request, response: AccountResponse) => {
      const body = (request.body ?? {}) as DecisionBody;
      expect(body.decision, 'decision', isDecision, `Decision must be one of ${decisionStatuses.join(', ')}.`);
      if (body.reason !== undefined) {
        expect(body.reason, 'reason', isReason, 'Reason must be 1 to 1000 characters.');
      }

      const principal = response.locals.principal!;
      const existing = await applications.findById(String(request.params.id));
      if (!existing) throw new AccountHttpError(404);
      if (isTerminalStatus(existing.status)) {
        throw new AccountHttpError(409);
      }

      try {
        const { application } = await applications.applyDecision(String(request.params.id), {
          decision: body.decision as DecisionStatus,
          actorId: principal.subject,
          actorRole: principal.role as UserRole,
          reason: typeof body.reason === 'string' ? body.reason : null,
        });
        response.status(200).json(renderApplication(application));
      } catch (error) {
        if (error instanceof AccountRepositoryError && error.code === 'not_found') {
          throw new AccountHttpError(404);
        }
        if (error instanceof AccountRepositoryError && error.code === 'already_exists') {
          throw new AccountHttpError(409);
        }
        throw error;
      }
    },
  );

  return router;
}
