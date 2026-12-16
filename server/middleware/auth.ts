import type { NextFunction, Request, Response } from 'express';
import { ApiError, asyncHandler } from './errors';
import type { WorkflowRepositories } from '../repositories/workflow';
import type { AuthService, AuthUser, Role } from '../services/authService';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

/**
 * requireAuth verifies the JWT, then reloads the user from the DB.
 * Role/active checks therefore reflect current DB state, not stale
 * token claims — demotion or deactivation takes effect immediately.
 */
export function requireAuth(auth: AuthService, repos: WorkflowRepositories) {
  return asyncHandler(async (req: Request, _res: Response, next: NextFunction) => {
    const header = req.headers.authorization;
    if (!header?.startsWith('Bearer ')) {
      throw new ApiError(401, 'UNAUTHENTICATED', 'Missing Bearer access token');
    }
    let userId: number;
    try {
      ({ userId } = await auth.verifyAccessToken(header.slice(7)));
    } catch {
      throw new ApiError(401, 'UNAUTHENTICATED', 'Invalid or expired access token');
    }
    const user = await repos.findUserById(userId);
    if (!user || !user.isActive) {
      throw new ApiError(401, 'UNAUTHENTICATED', 'User no longer exists or is inactive');
    }
    req.user = {
      id: user.id, email: user.email, displayName: user.displayName, role: user.role as Role,
    };
    next();
  });
}

export function requireRole(...roles: Role[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) return next(new ApiError(401, 'UNAUTHENTICATED', 'Login required'));
    if (!roles.includes(req.user.role)) {
      return next(
        new ApiError(
          403, 'FORBIDDEN',
          `Role ${req.user.role} cannot perform this action (requires ${roles.join(' or ')})`,
        ),
      );
    }
    next();
  };
}
