import { z } from 'zod';

export const createQueueSchema = z.object({
  projectId: z.string().uuid('Valid project ID is required'),
  name: z
    .string()
    .min(1, 'Queue name is required')
    .max(100, 'Queue name must be at most 100 characters')
    .regex(/^[a-zA-Z0-9_-]+$/, 'Queue name must contain only letters, numbers, hyphens, and underscores')
    .trim(),
  description: z.string().max(500, 'Description cannot exceed 500 characters').optional(),
  priority: z
    .number()
    .int('Priority must be an integer')
    .min(0, 'Priority must be at least 0')
    .max(100, 'Priority cannot exceed 100')
    .default(0),
  concurrencyLimit: z
    .number()
    .int('Concurrency limit must be an integer')
    .min(1, 'Concurrency limit must be at least 1')
    .max(1000, 'Concurrency limit cannot exceed 1000')
    .default(10),
  retryPolicyId: z.string().uuid('Valid retry policy ID is required').nullable().optional(),
  isPaused: z.boolean().default(false),
  rateLimitMax: z
    .number()
    .int('Rate limit max must be an integer')
    .min(1, 'Rate limit max must be at least 1')
    .nullable()
    .optional(),
  rateLimitWindowMs: z
    .number()
    .int('Rate limit window must be an integer')
    .min(100, 'Rate limit window must be at least 100ms')
    .nullable()
    .optional(),
});

export const updateQueueSchema = z.object({
  name: z
    .string()
    .min(1, 'Queue name cannot be empty')
    .max(100, 'Queue name must be at most 100 characters')
    .regex(/^[a-zA-Z0-9_-]+$/, 'Queue name must contain only letters, numbers, hyphens, and underscores')
    .trim()
    .optional(),
  description: z.string().max(500, 'Description cannot exceed 500 characters').nullable().optional(),
  priority: z
    .number()
    .int('Priority must be an integer')
    .min(0, 'Priority must be at least 0')
    .max(100, 'Priority cannot exceed 100')
    .optional(),
  concurrencyLimit: z
    .number()
    .int('Concurrency limit must be an integer')
    .min(1, 'Concurrency limit must be at least 1')
    .max(1000, 'Concurrency limit cannot exceed 1000')
    .optional(),
  retryPolicyId: z.string().uuid().nullable().optional(),
  rateLimitMax: z.number().int().min(1).nullable().optional(),
  rateLimitWindowMs: z.number().int().min(100).nullable().optional(),
});

export const listQueuesQuerySchema = z.object({
  projectId: z.string().uuid().optional(),
  organizationId: z.string().uuid().optional(),
  search: z.string().optional(),
  isPaused: z
    .string()
    .optional()
    .transform((val) => (val === undefined ? undefined : val === 'true')),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const queueIdParamSchema = z.object({
  id: z.string().uuid('Valid queue ID is required'),
});

export type CreateQueueInput = z.infer<typeof createQueueSchema>;
export type UpdateQueueInput = z.infer<typeof updateQueueSchema>;
export type ListQueuesQuery = z.infer<typeof listQueuesQuerySchema>;
