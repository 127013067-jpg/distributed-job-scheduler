import { z } from 'zod';

export const createProjectSchema = z.object({
  organizationId: z.string().uuid('Invalid Organization ID format'),
  name: z
    .string()
    .min(2, 'Project name must be at least 2 characters long')
    .max(100, 'Project name cannot exceed 100 characters')
    .trim(),
  description: z.string().max(500, 'Description cannot exceed 500 characters').trim().optional(),
});

export const updateProjectSchema = z.object({
  name: z
    .string()
    .min(2, 'Project name must be at least 2 characters long')
    .max(100, 'Project name cannot exceed 100 characters')
    .trim()
    .optional(),
  description: z.string().max(500, 'Description cannot exceed 500 characters').trim().optional(),
});

export const listProjectsQuerySchema = z.object({
  organizationId: z.string().uuid('Invalid Organization ID format').optional(),
  search: z.string().trim().optional(),
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().positive().max(100).default(20),
});

export const projectIdParamSchema = z.object({
  id: z.string().uuid('Invalid Project ID format'),
});

export type CreateProjectInput = z.infer<typeof createProjectSchema>;
export type UpdateProjectInput = z.infer<typeof updateProjectSchema>;
export type ListProjectsQuery = z.infer<typeof listProjectsQuerySchema>;
