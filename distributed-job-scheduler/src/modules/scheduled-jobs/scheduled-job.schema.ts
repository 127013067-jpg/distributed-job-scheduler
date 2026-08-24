import { z } from 'zod';
import { CronExpressionParser } from 'cron-parser';
import { jobRegistry } from '../jobs/job-registry.js';

/**
 * Validates standard 5 or 6 field cron expression with optional timezone.
 */
export function validateCronExpression(cronSpec: string, tz: string = 'UTC'): boolean {
  try {
    CronExpressionParser.parse(cronSpec, { tz });
    return true;
  } catch (err) {
    return false;
  }
}

/**
 * Calculates next run date from cron specification and timezone.
 */
export function calculateNextRun(cronSpec: string, tz: string = 'UTC', fromDate: Date = new Date()): Date {
  const interval = CronExpressionParser.parse(cronSpec, {
    tz,
    currentDate: fromDate,
  });
  return interval.next().toDate();
}

export const createScheduledJobSchema = z.object({
  projectId: z.string().uuid('Valid projectId UUID is required'),
  queueId: z.string().uuid('Valid queueId UUID is required'),
  name: z.string().min(2, 'Name must be at least 2 characters').max(100),
  type: z.string().min(1, 'Job type is required').refine(
    (type) => jobRegistry.isSupported(type),
    { message: 'Unsupported job type' }
  ),
  payload: z.record(z.string(), z.any()).default({}),
  cronSpec: z.string().min(5, 'Valid cron expression required').refine(
    (spec) => validateCronExpression(spec),
    { message: 'Invalid cron expression format (e.g. "0 9 * * *" or "*/15 * * * *")' }
  ),
  timezone: z.string().default('UTC').refine(
    (tz) => {
      try {
        Intl.DateTimeFormat(undefined, { timeZone: tz });
        return true;
      } catch (e) {
        return false;
      }
    },
    { message: 'Invalid IANA timezone (e.g. "UTC", "America/New_York", "Europe/London")' }
  ),
  priority: z.coerce.number().int().min(1).max(10).default(5),
  maxAttempts: z.coerce.number().int().min(1).max(50).default(3),
  isActive: z.boolean().default(true),
});

export const updateScheduledJobSchema = z.object({
  name: z.string().min(2).max(100).optional(),
  type: z.string().optional().refine(
    (type) => !type || jobRegistry.isSupported(type),
    { message: 'Unsupported job type' }
  ),
  payload: z.record(z.string(), z.any()).optional(),
  cronSpec: z.string().min(5).optional().refine(
    (spec) => !spec || validateCronExpression(spec),
    { message: 'Invalid cron expression' }
  ),
  timezone: z.string().optional().refine(
    (tz) => {
      if (!tz) return true;
      try {
        Intl.DateTimeFormat(undefined, { timeZone: tz });
        return true;
      } catch (e) {
        return false;
      }
    },
    { message: 'Invalid IANA timezone' }
  ),
  priority: z.coerce.number().int().min(1).max(10).optional(),
  maxAttempts: z.coerce.number().int().min(1).max(50).optional(),
  isActive: z.boolean().optional(),
});

export const listScheduledJobsQuerySchema = z.object({
  projectId: z.string().uuid().optional(),
  queueId: z.string().uuid().optional(),
  organizationId: z.string().uuid().optional(),
  isActive: z.preprocess((val) => {
    if (val === 'true' || val === true) return true;
    if (val === 'false' || val === false) return false;
    return undefined;
  }, z.boolean().optional()),
  search: z.string().optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const scheduledJobIdParamSchema = z.object({
  id: z.string().uuid('Invalid scheduled job ID format'),
});

export type CreateScheduledJobInput = z.infer<typeof createScheduledJobSchema>;
export type UpdateScheduledJobInput = z.infer<typeof updateScheduledJobSchema>;
export type ListScheduledJobsQuery = z.infer<typeof listScheduledJobsQuerySchema>;
