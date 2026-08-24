import { z } from 'zod';
import { RetryStrategy } from '../../types/index.js';

export const createRetryPolicySchema = z.object({
  projectId: z.string().uuid('Valid project ID is required'),
  name: z
    .string()
    .min(1, 'Retry policy name is required')
    .max(100, 'Retry policy name must be at most 100 characters')
    .trim(),
  strategy: z.nativeEnum(RetryStrategy, {
    message: 'Strategy must be FIXED, LINEAR, or EXPONENTIAL',
  }),
  maxAttempts: z
    .number()
    .int('Max attempts must be an integer')
    .min(1, 'Max attempts must be at least 1')
    .max(50, 'Max attempts cannot exceed 50')
    .default(3),
  initialDelaySec: z
    .number()
    .int('Initial delay must be an integer')
    .min(0, 'Initial delay cannot be negative')
    .max(86400, 'Initial delay cannot exceed 24 hours')
    .default(5),
  maxDelaySec: z
    .number()
    .int('Max delay must be an integer')
    .min(0, 'Max delay cannot be negative')
    .max(604800, 'Max delay cannot exceed 7 days')
    .default(300),
  jitter: z.boolean().default(true),
  backoffMultiplier: z
    .number()
    .min(1.0, 'Backoff multiplier must be at least 1.0')
    .max(10.0, 'Backoff multiplier cannot exceed 10.0')
    .default(2.0)
    .optional(),
});

export const updateRetryPolicySchema = z.object({
  name: z
    .string()
    .min(1, 'Retry policy name cannot be empty')
    .max(100, 'Retry policy name must be at most 100 characters')
    .trim()
    .optional(),
  strategy: z
    .nativeEnum(RetryStrategy, {
      message: 'Strategy must be FIXED, LINEAR, or EXPONENTIAL',
    })
    .optional(),
  maxAttempts: z
    .number()
    .int('Max attempts must be an integer')
    .min(1, 'Max attempts must be at least 1')
    .max(50, 'Max attempts cannot exceed 50')
    .optional(),
  initialDelaySec: z
    .number()
    .int('Initial delay must be an integer')
    .min(0, 'Initial delay cannot be negative')
    .max(86400, 'Initial delay cannot exceed 24 hours')
    .optional(),
  maxDelaySec: z
    .number()
    .int('Max delay must be an integer')
    .min(0, 'Max delay cannot be negative')
    .max(604800, 'Max delay cannot exceed 7 days')
    .optional(),
  jitter: z.boolean().optional(),
  backoffMultiplier: z
    .number()
    .min(1.0, 'Backoff multiplier must be at least 1.0')
    .max(10.0, 'Backoff multiplier cannot exceed 10.0')
    .optional(),
});

export const listRetryPoliciesQuerySchema = z.object({
  projectId: z.string().uuid().optional(),
  organizationId: z.string().uuid().optional(),
  search: z.string().optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const retryPolicyIdParamSchema = z.object({
  id: z.string().uuid('Valid retry policy ID is required'),
});

export const previewRetryPolicySchema = z.object({
  strategy: z.nativeEnum(RetryStrategy),
  maxAttempts: z.number().int().min(1).max(50).default(5),
  initialDelaySec: z.number().min(0).default(5),
  maxDelaySec: z.number().min(0).default(300),
  jitter: z.boolean().default(false),
  backoffMultiplier: z.number().min(1).max(10).default(2.0).optional(),
});

export type CreateRetryPolicyInput = z.infer<typeof createRetryPolicySchema>;
export type UpdateRetryPolicyInput = z.infer<typeof updateRetryPolicySchema>;
export type ListRetryPoliciesQuery = z.infer<typeof listRetryPoliciesQuerySchema>;
export type PreviewRetryPolicyInput = z.infer<typeof previewRetryPolicySchema>;
