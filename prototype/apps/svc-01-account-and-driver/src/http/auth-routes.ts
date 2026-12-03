import { json, Router } from 'express';
import type { NextFunction, Request } from 'express';
import { AccountRepositoryError } from '../domain/errors.js';
import type { DriverRepository } from '../domain/driver.js';
import { userRoles, type UserRepository, type UserRole } from '../domain/user.js';
import { hashPassword, verifyPassword } from '../auth/password.js';
import { signToken, TokenError, verifyToken, type TokenConfig } from '../auth/jwt.js';
import { AccountHttpError, type AccountResponse, type ErrorDetail } from './errors.js';

export const authPath = '/v1/auth';

export interface AuthRoutesDependencies {
  readonly users: UserRepository;
  readonly drivers?: Pick<DriverRepository, 'findByUserId'>;
  readonly tokens: TokenConfig;
  readonly now?: () => Date;
}

type RegisterBody = { email?: unknown; password?: unknown; displayName?: unknown; role?: unknown };
type LoginBody = { email?: unknown; password?: unknown; otp?: unknown };
type RefreshBody = { refreshToken?: unknown };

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

function isNonEmptyString(value: unknown, max = 1_000): value is string {
  return typeof value === 'string' && value.length >= 1 && value.length <= max;
}

function isEmail(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 320 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function isPasswordShape(value: unknown): value is string {
  return typeof value === 'string' && value.length >= 8 && value.length <= 128;
}

function isRole(value: unknown): value is Exclude<UserRole, 'admin'> {
  return value === 'rider' || value === 'driver';
}

function isOtpShape(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9]{6}$/.test(value);
}

export function createAuthRouter({ users, drivers, tokens, now = () => new Date() }: AuthRoutesDependencies): Router {
  const router = Router();
  const parseJson = json({ limit: '16kb', strict: false });

  async function issueTokens(subject: string, role: UserRole) {
    const driver = role === 'driver' ? await drivers?.findByUserId(subject) : undefined;
    return {
      accessToken: signToken(tokens, { subject, role, driverId: driver?.id, type: 'access', now: now() }),
      refreshToken: signToken(tokens, { subject, role, type: 'refresh', now: now() }),
      expiresInSeconds: tokens.accessTtlSeconds,
    };
  }

  router.post('/register', requireJson, parseJson, async (request: Request, response: AccountResponse) => {
    const body = (request.body ?? {}) as RegisterBody;
    expect(body.email, 'email', isEmail, 'A valid email address is required.');
    expect(body.password, 'password', isPasswordShape, 'Password must be 8 to 128 characters.');
    expect(body.displayName, 'displayName', (v) => isNonEmptyString(v, 1_000), 'A display name of 1 to 1000 characters is required.');
    expect(body.role, 'role', isRole, 'Role must be either rider or driver.');

    const passwordHash = await hashPassword(body.password as string);
    try {
      const created = await users.insert({
        email: body.email as string,
        displayName: body.displayName as string,
        passwordHash,
        role: body.role as UserRole,
      });
      response.status(201).json({
        id: created.id, email: created.email, displayName: created.displayName, role: created.role,
      });
    } catch (error) {
      if (error instanceof AccountRepositoryError && error.code === 'already_exists') {
        throw new AccountHttpError(409);
      }
      throw error;
    }
  });

  router.post('/login', requireJson, parseJson, async (request: Request, response: AccountResponse) => {
    const body = (request.body ?? {}) as LoginBody;
    expect(body.email, 'email', isEmail, 'A valid email address is required.');
    expect(body.password, 'password', isPasswordShape, 'Password must be 8 to 128 characters.');
    expect(body.otp, 'otp', isOtpShape, 'OTP must be exactly six digits.');

    const user = await users.findByEmail(body.email as string);
    if (!user || !(await verifyPassword(body.password as string, user.passwordHash))) {
      throw new AccountHttpError(401);
    }
    response.status(200).json(await issueTokens(user.id, user.role));
  });

  router.post('/refresh', requireJson, parseJson, async (request: Request, response: AccountResponse) => {
    const body = (request.body ?? {}) as RefreshBody;
    expect(body.refreshToken, 'refreshToken', (v) => typeof v === 'string' && v.length > 0, 'A refresh token is required.');
    try {
      const claims = verifyToken(tokens, body.refreshToken as string, 'refresh');
      if (!(userRoles as readonly string[]).includes(claims.role)) {
        throw new AccountHttpError(401);
      }
      response.status(200).json(await issueTokens(claims.sub, claims.role as UserRole));
    } catch (error) {
      if (error instanceof TokenError) throw new AccountHttpError(401);
      throw error;
    }
  });

  return router;
}
