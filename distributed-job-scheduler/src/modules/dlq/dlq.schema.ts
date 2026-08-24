import { z } from 'zod';

export const listDLQQuerySchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().positive().max(100).default(20),
  queueId: z.string().uuid().optional(),
  projectId: z.string().uuid().optional(),
  organizationId: z.string().uuid().optional(),
  reason: z.string().optional(),
  search: z.string().optional(),
  fromCreatedAt: z.string().datetime().optional(),
  toCreatedAt: z.string().datetime().optional(),
  sortBy: z.enum(['createdAt', 'attemptCount', 'failureReason']).default('createdAt'),
  sortOrder: z.enum(['asc', 'desc']).default('desc'),
});

export const dlqIdParamSchema = z.object({
  id: z.string().uuid('Invalid DLQ ID format'),
});

export const retryDLQSchema = z.object({
  resetAttempts: z.boolean().default(true),
  delayMs: z.number().int().nonnegative().optional(),
});

export type ListDLQQuery = z.infer<typeof listDLQQuerySchema>;
export type RetryDLQInput = z.infer<typeof retryDLQSchema>;
