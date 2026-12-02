import type { NextFunction, Request } from 'express';
import { AccountHttpError, type AccountResponse } from '../http/errors.js';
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
