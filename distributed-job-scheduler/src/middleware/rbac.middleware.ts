import { Request, Response, NextFunction } from 'express';
import { Role } from '../types/index.js';
import { sendError } from '../utils/response.js';

export const ROLE_HIERARCHY: Record<Role, number> = {
  [Role.VIEWER]: 1,
  [Role.MEMBER]: 2,
  [Role.ADMIN]: 3,
  [Role.OWNER]: 4,
};

export function hasMinimumRole(userRole: Role, requiredRole: Role): boolean {
  return ROLE_HIERARCHY[userRole] >= ROLE_HIERARCHY[requiredRole];
}

export interface RbacOptions {
  paramName?: string;
  queryParamName?: string;
  bodyParamName?: string;
}

export function requireOrgRole(requiredRole: Role, options: RbacOptions = {}) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.user) {
      return sendError(res, 'Authentication required', 401, 'UNAUTHORIZED');
    }

    const {
      paramName = 'id',
      queryParamName = 'organizationId',
      bodyParamName = 'organizationId',
    } = options;

    const orgId =
      req.params[paramName] ||
      (req.query[queryParamName] as string) ||
      req.body?.[bodyParamName] ||
      req.organizationId;

    if (!orgId) {
      return sendError(res, 'Organization context is missing from request', 400, 'ORG_CONTEXT_MISSING');
    }

    const membership = req.user.memberships.find((m) => m.organizationId === orgId);

    if (!membership) {
      return sendError(res, 'You are not a member of this organization', 403, 'FORBIDDEN_ORGANIZATION');
    }

    if (!hasMinimumRole(membership.role, requiredRole)) {
      return sendError(
        res,
        `Permission denied. Requires ${requiredRole} role or higher in this organization`,
        403,
        'INSUFFICIENT_PERMISSIONS',
        {
          currentRole: membership.role,
          requiredRole,
        }
      );
    }

    req.organizationId = orgId;
    next();
  };
}

export function requireAnyOrgAccess(options: RbacOptions = {}) {
  return requireOrgRole(Role.VIEWER, options);
}
