import { Router } from 'express';
import type { Request } from 'express';
import type { UserRepository } from '../domain/user.js';
import { requireAccessToken } from '../auth/middleware.js';
import type { TokenConfig } from '../auth/jwt.js';
import { AccountHttpError, type AccountResponse } from './errors.js';

export const usersPath = '/v1/users';

export interface UserRoutesDependencies {
  readonly users: UserRepository;
  readonly tokens: TokenConfig;
}

export function createUserRouter({ users, tokens }: UserRoutesDependencies): Router {
  const router = Router();
  router.get('/:userId', requireAccessToken(tokens), async (request: Request, response: AccountResponse) => {
    const principal = response.locals.principal;
    if (!principal) throw new AccountHttpError(401);
    const { userId } = request.params;
    if (principal.subject !== userId) throw new AccountHttpError(403);
    const user = await users.findById(userId);
    if (!user) throw new AccountHttpError(404);
    response.status(200).json({ id: user.id, email: user.email, displayName: user.displayName, role: user.role });
  });
  return router;
}
