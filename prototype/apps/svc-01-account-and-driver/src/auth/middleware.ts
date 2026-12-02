import type { NextFunction, Request } from 'express';
import { AccountHttpError, type AccountResponse } from '../http/errors.js';
import type { UserRole } from '../domain/user.js';
import { TokenError, verifyToken, type TokenConfig } from './jwt.js';

const bearerPattern = /^Bearer +([A-Za-z0-9._~+/-]+=*)$/i;

export function requireAccessToken(config: TokenConfig) {
  return (request: Request, response: AccountResponse, next: NextFunction): void => {
    const token = bearerPattern.exec(request.get('Authorization') ?? '')?.[1];
    if (!token) {
      next(new AccountHttpError(401));
      return;
    }
    try {
      const claims = verifyToken(config, token, 'access');
      response.locals.principal = { subject: claims.sub, role: claims.role };
      next();
    } catch (error) {
      if (error instanceof TokenError) {
        next(new AccountHttpError(401));
        return;
      }
      next(error);
    }
  };
}

export function requireServiceToken(config: TokenConfig) {
  return (request: Request, response: AccountResponse, next: NextFunction): void => {
    const token = bearerPattern.exec(request.get('Authorization') ?? '')?.[1];
    if (!token) {
      next(new AccountHttpError(401));
      return;
    }
    try {
      const claims = verifyToken(config, token, 'service');
      if (claims.role !== 'service') {
        next(new AccountHttpError(403));
        return;
      }
      response.locals.principal = { subject: claims.sub, role: claims.role };
      next();
    } catch (error) {
      if (error instanceof TokenError) {
        next(new AccountHttpError(401));
        return;
      }
      next(error);
    }
  };
}

export function requireRole(...allowed: readonly UserRole[]) {
  return (_request: Request, response: AccountResponse, next: NextFunction): void => {
    const principal = response.locals.principal;
    if (!principal) {
      next(new AccountHttpError(401));
      return;
    }
    if (!allowed.includes(principal.role as UserRole)) {
      next(new AccountHttpError(403));
      return;
    }
    next();
  };
}
