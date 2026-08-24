import { z } from 'zod';
import { Role } from '../../types/index.js';

export const createOrganizationSchema = z.object({
  name: z
    .string()
    .min(2, 'Organization name must be at least 2 characters long')
    .max(100, 'Organization name cannot exceed 100 characters')
    .trim(),
});

export const addMemberSchema = z.object({
  email: z
    .string()
    .min(1, 'User email is required')
    .email('Please provide a valid email address')
    .trim()
    .toLowerCase(),
  role: z.nativeEnum(Role, {
    message: 'Role must be OWNER, ADMIN, MEMBER, or VIEWER',
  }),
});

export const updateMemberRoleSchema = z.object({
  role: z.nativeEnum(Role, {
    message: 'Role must be OWNER, ADMIN, MEMBER, or VIEWER',
  }),
});

export const orgIdParamSchema = z.object({
  id: z.string().uuid('Invalid Organization ID format'),
});

export const memberIdParamSchema = z.object({
  id: z.string().uuid('Invalid Organization ID format'),
  memberId: z.string().uuid('Invalid Member ID format'),
});

export type CreateOrganizationInput = z.infer<typeof createOrganizationSchema>;
export type AddMemberInput = z.infer<typeof addMemberSchema>;
export type UpdateMemberRoleInput = z.infer<typeof updateMemberRoleSchema>;
