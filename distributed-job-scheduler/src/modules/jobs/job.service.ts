import crypto from 'crypto';
import { prisma } from '../../config/database.js';
import { JobStatus, Role } from '../../types/index.js';
import { AppError } from '../../utils/response.js';
import { AuditService } from '../audit/audit.service.js';
import { JobStateMachine } from './job-state-machine.js';
import {
  CreateJobInput,
  CreateBatchJobsInput,
  ListJobsQuery,
  CancelJobInput,
  RetryJobInput,
} from './job.schema.js';

export class JobService {
  /**
   * Helper to verify user permissions on the queue's owning organization.
   */
  private static async verifyQueueAccess(
    queueId: string,
    userId: string,
    minRole?: Role
  ) {
    const queue = await prisma.queue.findUnique({
      where: { id: queueId },
      include: {
        project: {
          include: {
            organization: true,
          },
        },
        retryPolicy: true,
      },
    });

    if (!queue) {
      throw new AppError('Queue not found', 404, 'QUEUE_NOT_FOUND');
    }

    const membership = await prisma.organizationMember.findUnique({
      where: {
        userId_organizationId: {
          userId,
          organizationId: queue.project.organizationId,
        },
      },
    });

    if (!membership) {
      throw new AppError('Access denied to this queue', 403, 'FORBIDDEN');
    }

    if (minRole) {
      const hierarchy: Record<Role, number> = {
        [Role.OWNER]: 4,
        [Role.ADMIN]: 3,
        [Role.MEMBER]: 2,
        [Role.VIEWER]: 1,
      };

      if (hierarchy[membership.role] < hierarchy[minRole]) {
        throw new AppError(
          `Action requires minimum ${minRole} role`,
          403,
          'INSUFFICIENT_PERMISSIONS'
        );
      }
    }

    return { queue, membership };
  }

  /**
   * Helper to verify user permissions on a specific job.
   */
  private static async verifyJobAccess(
    jobId: string,
    userId: string,
    minRole?: Role
  ) {
    const job = await prisma.job.findUnique({
      where: { id: jobId },
      include: {
        queue: {
          include: {
            project: {
              include: {
                organization: true,
              },
            },
            retryPolicy: true,
          },
        },
        executions: {
          orderBy: { startedAt: 'desc' },
        },
        logs: {
          orderBy: { timestamp: 'asc' },
        },
        dependencies: {
          include: { parentJob: true },
        },
        dependents: {
          include: { childJob: true },
        },
      },
    });

    if (!job) {
      throw new AppError('Job not found', 404, 'JOB_NOT_FOUND');
    }

    const membership = await prisma.organizationMember.findUnique({
      where: {
        userId_organizationId: {
          userId,
          organizationId: job.queue.project.organizationId,
        },
      },
    });

    if (!membership) {
      throw new AppError('Access denied to this job', 403, 'FORBIDDEN');
    }

    if (minRole) {
      const hierarchy: Record<Role, number> = {
        [Role.OWNER]: 4,
        [Role.ADMIN]: 3,
        [Role.MEMBER]: 2,
        [Role.VIEWER]: 1,
      };

      if (hierarchy[membership.role] < hierarchy[minRole]) {
        throw new AppError(
          `Action requires minimum ${minRole} role`,
          403,
          'INSUFFICIENT_PERMISSIONS'
        );
      }
    }

    return { job, membership };
  }

  /**
   * Create a single job (Immediate, Delayed, or Scheduled).
   * Supports queue-scoped idempotency keys.
   */
  static async createJob(userId: string, input: CreateJobInput) {
    // 1. Verify queue access (MEMBER or above can create jobs)
    const { queue } = await this.verifyQueueAccess(input.queueId, userId, Role.MEMBER);

    // 2. Check Idempotency Key if provided
    if (input.idempotencyKey) {
      const existingJob = await prisma.job.findUnique({
        where: {
          queueId_idempotencyKey: {
            queueId: input.queueId,
            idempotencyKey: input.idempotencyKey,
          },
        },
      });

      if (existingJob) {
        return {
          ...existingJob,
          isDuplicate: true,
        };
      }
    }

    // 3. Compute scheduledAt and initial status
    const now = new Date();
    let scheduledAt = now;

    if (input.delayMs && input.delayMs > 0) {
      scheduledAt = new Date(now.getTime() + input.delayMs);
    } else if (input.scheduledAt) {
      scheduledAt = new Date(input.scheduledAt);
    }

    // If scheduledAt is in the future (> 100ms tolerance), status is SCHEDULED. Otherwise QUEUED.
    const isFuture = scheduledAt.getTime() > now.getTime() + 100;
    const initialStatus = isFuture ? JobStatus.SCHEDULED : JobStatus.QUEUED;

    // 4. Resolve maxAttempts from input, queue retry policy, or fallback default (3)
    const maxAttempts =
      input.maxAttempts ?? queue.retryPolicy?.maxAttempts ?? 3;

    // 5. Resolve priority (1..10, default 5)
    const priority = input.priority ?? 5;

    // 6. Validate dependencies if provided
    if (input.dependencyJobIds && input.dependencyJobIds.length > 0) {
      const parentJobs = await prisma.job.findMany({
        where: {
          id: { in: input.dependencyJobIds },
          queueId: input.queueId,
        },
      });

      if (parentJobs.length !== input.dependencyJobIds.length) {
        throw new AppError(
          'One or more dependency jobs do not exist in the same queue',
          400,
          'INVALID_DEPENDENCY'
        );
      }
    }

    // 7. Create Job in database
    const job = await prisma.job.create({
      data: {
        queueId: input.queueId,
        type: input.type,
        payload: input.payload,
        status: initialStatus,
        priority,
        maxAttempts,
        scheduledAt,
        idempotencyKey: input.idempotencyKey ?? null,
        metadata: input.metadata ?? null,
        timeoutSec: input.timeout ?? 300,
        dependencies: input.dependencyJobIds && input.dependencyJobIds.length > 0
          ? {
              create: input.dependencyJobIds.map((parentJobId) => ({
                parentJobId,
              })),
            }
          : undefined,
      },
    });

    // 8. Record audit log
    await AuditService.record({
      organizationId: queue.project.organizationId,
      userId,
      action: 'JOB_CREATED',
      resourceType: 'Job',
      resourceId: job.id,
      metadata: {
        queueId: job.queueId,
        type: job.type,
        status: job.status,
        priority: job.priority,
        scheduledAt: job.scheduledAt,
        idempotencyKey: job.idempotencyKey,
      },
    });

    return {
      ...job,
      isDuplicate: false,
    };
  }

  /**
   * Create batch jobs atomically inside a single transaction.
   */
  static async createBatchJobs(userId: string, input: CreateBatchJobsInput) {
    const { queue } = await this.verifyQueueAccess(input.queueId, userId, Role.MEMBER);
    const batchId = crypto.randomUUID();
    const now = new Date();

    const createdJobs = await prisma.$transaction(async (tx) => {
      const results = [];

      for (const item of input.jobs) {
        // Compute scheduledAt and status
        let scheduledAt = now;
        if (item.delayMs && item.delayMs > 0) {
          scheduledAt = new Date(now.getTime() + item.delayMs);
        } else if (item.scheduledAt) {
          scheduledAt = new Date(item.scheduledAt);
        }

        const isFuture = scheduledAt.getTime() > now.getTime() + 100;
        const status = isFuture ? JobStatus.SCHEDULED : JobStatus.QUEUED;
        const maxAttempts = item.maxAttempts ?? queue.retryPolicy?.maxAttempts ?? 3;
        const priority = item.priority ?? 5;

        // Check idempotency if key present in item
        if (item.idempotencyKey) {
          const existing = await tx.job.findUnique({
            where: {
              queueId_idempotencyKey: {
                queueId: input.queueId,
                idempotencyKey: item.idempotencyKey,
              },
            },
          });
          if (existing) {
            results.push(existing);
            continue;
          }
        }

        const job = await tx.job.create({
          data: {
            queueId: input.queueId,
            type: item.type,
            payload: item.payload,
            status,
            priority,
            maxAttempts,
            scheduledAt,
            idempotencyKey: item.idempotencyKey ?? null,
            metadata: item.metadata ?? null,
            timeoutSec: item.timeout ?? 300,
            batchId,
          },
        });

        results.push(job);
      }

      return results;
    });

    // Record audit log
    await AuditService.record({
      organizationId: queue.project.organizationId,
      userId,
      action: 'JOB_BATCH_CREATED',
      resourceType: 'JobBatch',
      resourceId: batchId,
      metadata: {
        queueId: input.queueId,
        totalJobs: createdJobs.length,
        jobIds: createdJobs.map((j) => j.id),
      },
    });

    return {
      batchId,
      totalJobs: createdJobs.length,
      jobIds: createdJobs.map((j) => j.id),
      createdAt: now,
      jobs: createdJobs,
    };
  }

  /**
   * List jobs across authorized organizations with extensive filtering & pagination.
   */
  static async listJobs(userId: string, query: ListJobsQuery) {
    // 1. Fetch user memberships to restrict query to authorized orgs
    const memberships = await prisma.organizationMember.findMany({
      where: { userId },
      select: { organizationId: true },
    });

    const userOrgIds = memberships.map((m) => m.organizationId);
    if (userOrgIds.length === 0) {
      return { items: [], total: 0, page: query.page, limit: query.limit, totalPages: 0 };
    }

    const where: any = {
      queue: {
        project: {
          organizationId: query.organizationId
            ? { in: userOrgIds.filter((id) => id === query.organizationId) }
            : { in: userOrgIds },
        },
      },
    };

    if (query.queueId) {
      where.queueId = query.queueId;
    }

    if (query.projectId) {
      where.queue.projectId = query.projectId;
    }

    if (query.status) {
      where.status = query.status;
    }

    if (query.type) {
      where.type = query.type;
    }

    if (query.priority !== undefined) {
      where.priority = query.priority;
    }

    if (query.batchId) {
      where.batchId = query.batchId;
    }

    if (query.fromScheduledAt || query.toScheduledAt) {
      where.scheduledAt = {};
      if (query.fromScheduledAt) where.scheduledAt.gte = new Date(query.fromScheduledAt);
      if (query.toScheduledAt) where.scheduledAt.lte = new Date(query.toScheduledAt);
    }

    if (query.fromCreatedAt || query.toCreatedAt) {
      where.createdAt = {};
      if (query.fromCreatedAt) where.createdAt.gte = new Date(query.fromCreatedAt);
      if (query.toCreatedAt) where.createdAt.lte = new Date(query.toCreatedAt);
    }

    if (query.search) {
      where.OR = [
        { type: { contains: query.search, mode: 'insensitive' } },
        { idempotencyKey: { contains: query.search, mode: 'insensitive' } },
      ];
    }

    const skip = (query.page - 1) * query.limit;
    const orderBy: any = {};
    orderBy[query.sortBy] = query.sortOrder;

    const [items, total] = await Promise.all([
      prisma.job.findMany({
        where,
        skip,
        take: query.limit,
        orderBy,
        include: {
          queue: {
            select: {
              id: true,
              name: true,
              priority: true,
              isPaused: true,
              project: {
                select: {
                  id: true,
                  name: true,
                  organizationId: true,
                },
              },
            },
          },
          _count: {
            select: {
              executions: true,
              logs: true,
            },
          },
        },
      }),
      prisma.job.count({ where }),
    ]);

    return {
      items,
      total,
      page: query.page,
      limit: query.limit,
      totalPages: Math.ceil(total / query.limit),
    };
  }

  /**
   * Get job by ID with detailed relations.
   */
  static async getJobById(jobId: string, userId: string) {
    const { job } = await this.verifyJobAccess(jobId, userId);
    return job;
  }

  /**
   * Cancel a job if it has not completed.
   */
  static async cancelJob(jobId: string, userId: string, input: CancelJobInput) {
    const { job } = await this.verifyJobAccess(jobId, userId, Role.MEMBER);

    // Validate cancellation capability
    const cancelCheck = JobStateMachine.canCancel(job.status);
    if (!cancelCheck.allowed) {
      throw new AppError(
        cancelCheck.reason || 'Job cannot be cancelled in its current state',
        400,
        'CANNOT_CANCEL_JOB'
      );
    }

    // Validate state machine transition
    JobStateMachine.validateTransition(job.status, JobStatus.CANCELLED, job.id);

    const updated = await prisma.job.update({
      where: { id: jobId },
      data: {
        status: JobStatus.CANCELLED,
        completedAt: new Date(),
      },
    });

    // Record audit log
    await AuditService.record({
      organizationId: job.queue.project.organizationId,
      userId,
      action: 'JOB_CANCELLED',
      resourceType: 'Job',
      resourceId: job.id,
      metadata: {
        previousStatus: job.status,
        reason: input.reason || 'User cancelled',
      },
    });

    return updated;
  }

  /**
   * Manual retry foundation for failed, dead-letter, or cancelled jobs.
   */
  static async retryJob(jobId: string, userId: string, input: RetryJobInput) {
    const { job } = await this.verifyJobAccess(jobId, userId, Role.MEMBER);

    const retryCheck = JobStateMachine.canManualRetry(job.status);
    if (!retryCheck.allowed) {
      throw new AppError(
        retryCheck.reason || 'Cannot retry this job in its current status',
        400,
        'CANNOT_RETRY_JOB'
      );
    }

    // Check transition
    JobStateMachine.validateTransition(job.status, JobStatus.QUEUED, job.id);

    const updated = await prisma.job.update({
      where: { id: jobId },
      data: {
        status: JobStatus.QUEUED,
        scheduledAt: new Date(),
        claimedAt: null,
        startedAt: null,
        completedAt: null,
        failedAt: null,
        lockedByWorker: null,
        attemptCount: input.resetAttempts ? 0 : job.attemptCount,
      },
    });

    // Record audit log
    await AuditService.record({
      organizationId: job.queue.project.organizationId,
      userId,
      action: 'JOB_MANUAL_RETRY',
      resourceType: 'Job',
      resourceId: job.id,
      metadata: {
        previousStatus: job.status,
        resetAttempts: input.resetAttempts,
      },
    });

    return updated;
  }

  /**
   * Get executions history for a job.
   */
  static async getJobExecutions(jobId: string, userId: string) {
    await this.verifyJobAccess(jobId, userId);

    return prisma.jobExecution.findMany({
      where: { jobId },
      orderBy: { attemptNumber: 'asc' },
    });
  }

  /**
   * Get structured logs for a job.
   */
  static async getJobLogs(jobId: string, userId: string) {
    await this.verifyJobAccess(jobId, userId);

    return prisma.jobLog.findMany({
      where: { jobId },
      orderBy: { timestamp: 'asc' },
    });
  }

  /**
   * Get retry history for a job.
   */
  static async getJobRetries(jobId: string, userId: string) {
    await this.verifyJobAccess(jobId, userId);

    return prisma.jobRetry.findMany({
      where: { jobId },
      orderBy: { attemptNumber: 'asc' },
    });
  }
}
