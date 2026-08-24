import { z } from 'zod';
import { JobStatus } from '../../types/index.js';
import { jobRegistry } from './job-registry.js';

export const jobItemSchema = z.object({
  type: z.string().min(1, 'Job type is required').refine(
    (type) => jobRegistry.isSupported(type),
    { message: 'Unsupported job type' }
  ),
  payload: z.record(z.string(), z.any()).default({}),
  priority: z.coerce.number().int().min(1).max(10).default(5),
  scheduledAt: z.string().datetime({ offset: true }).optional(),
  delayMs: z.coerce.number().int().min(0).max(31536000000).optional(), // Up to 1 year
  maxAttempts: z.coerce.number().int().min(1).max(50).optional(),
  idempotencyKey: z.string().min(1).max(255).optional(),
  metadata: z.record(z.string(), z.any()).optional(),
  timeout: z.coerce.number().int().min(1).max(86400).optional(), // 1s to 24h
  dependencyJobIds: z.array(z.string().uuid()).optional(),
});

export const createJobSchema = jobItemSchema.extend({
  queueId: z.string().uuid('Valid queueId UUID is required'),
});

export const createBatchJobsSchema = z.object({
  queueId: z.string().uuid('Valid queueId UUID is required'),
  jobs: z.array(jobItemSchema).min(1, 'Batch must contain at least 1 job').max(1000, 'Batch cannot exceed 1000 jobs'),
});

export const listJobsQuerySchema = z.object({
  queueId: z.string().uuid().optional(),
  projectId: z.string().uuid().optional(),
  organizationId: z.string().uuid().optional(),
  status: z.nativeEnum(JobStatus).optional(),
  type: z.string().optional(),
  priority: z.coerce.number().int().min(1).max(10).optional(),
  batchId: z.string().uuid().optional(),
  search: z.string().optional(),
  fromScheduledAt: z.string().datetime().optional(),
  toScheduledAt: z.string().datetime().optional(),
  fromCreatedAt: z.string().datetime().optional(),
  toCreatedAt: z.string().datetime().optional(),
  sortBy: z.enum(['createdAt', 'scheduledAt', 'priority', 'status', 'attemptCount']).default('createdAt'),
  sortOrder: z.enum(['asc', 'desc']).default('desc'),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const jobIdParamSchema = z.object({
  id: z.string().uuid('Invalid job ID format'),
});

export const cancelJobSchema = z.object({
  reason: z.string().max(500).optional(),
});

export const retryJobSchema = z.object({
  resetAttempts: z.boolean().default(false).optional(),
});

export type CreateJobInput = z.infer<typeof createJobSchema>;
export type CreateBatchJobsInput = z.infer<typeof createBatchJobsSchema>;
export type ListJobsQuery = z.infer<typeof listJobsQuerySchema>;
export type CancelJobInput = z.infer<typeof cancelJobSchema>;
export type RetryJobInput = z.infer<typeof retryJobSchema>;
