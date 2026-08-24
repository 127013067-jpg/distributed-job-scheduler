import { Router } from 'express';
import { OrganizationController } from './organization.controller.js';
import { AuditController } from '../audit/audit.controller.js';
import { authenticate } from '../../middleware/auth.middleware.js';
import { requireOrgRole, requireAnyOrgAccess } from '../../middleware/rbac.middleware.js';
import { validateBody, validateParams } from '../../middleware/validate.middleware.js';
import { Role } from '../../types/index.js';
import {
  createOrganizationSchema,
  addMemberSchema,
  updateMemberRoleSchema,
  orgIdParamSchema,
  memberIdParamSchema,
} from './organization.schema.js';

const router = Router();

// All organization routes require authenticated user
router.use(authenticate);

// Organization collections
router.get('/', OrganizationController.list);
router.post('/', validateBody(createOrganizationSchema), OrganizationController.create);

// Single organization details
router.get(
  '/:id',
  validateParams(orgIdParamSchema),
  requireAnyOrgAccess({ paramName: 'id' }),
  OrganizationController.getById
);

// Member management
router.get(
  '/:id/members',
  validateParams(orgIdParamSchema),
  requireAnyOrgAccess({ paramName: 'id' }),
  OrganizationController.listMembers
);

router.post(
  '/:id/members',
  validateParams(orgIdParamSchema),
  requireOrgRole(Role.ADMIN, { paramName: 'id' }),
  validateBody(addMemberSchema),
  OrganizationController.addMember
);

router.patch(
  '/:id/members/:memberId',
  validateParams(memberIdParamSchema),
  requireOrgRole(Role.ADMIN, { paramName: 'id' }),
  validateBody(updateMemberRoleSchema),
  OrganizationController.updateMemberRole
);

router.delete(
  '/:id/members/:memberId',
  validateParams(memberIdParamSchema),
  requireOrgRole(Role.ADMIN, { paramName: 'id' }),
  OrganizationController.removeMember
);

// Organization audit logs (Requires Admin or Owner role)
router.get(
  '/:id/audit-logs',
  validateParams(orgIdParamSchema),
  requireOrgRole(Role.ADMIN, { paramName: 'id' }),
  AuditController.listByOrganization
);

export default router;
