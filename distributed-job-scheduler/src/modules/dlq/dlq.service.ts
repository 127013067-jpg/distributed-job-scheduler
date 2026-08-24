import { prisma } from '../../config/database.js';
import { JobStatus, Role, LogLevel } from '../../types/index.js';
import { AppError } from '../../utils/response.js';
import { AuditService } from '../audit/audit.service.js';
import { ListDLQQuery, RetryDLQInput } from './dlq.schema.js';
import { logger } from '../../utils/logger.js';

export class DLQService {
  /**
   * Helper to verify user permissions on the queue's owning organization.
   */
  private static async verifyDLQAccess(dlqId: string, userId: string, minRole?: Role) {
    const entry = await prisma.deadLetterQueueEntry.findUnique({
      where: { id: dlqId },
      include: {
        queue: {
          include: {
            project: {
              include: {
                organization: true,
              },
            },
          },
        },
        job: {
          include: {
            executions: {
              orderBy: { attemptNumber: 'desc' },
            },
            retries: {
              orderBy: { attemptNumber: 'asc' },
            },
          },
        },
      },
    });

    if (!entry) {
      throw new AppError('Dead letter queue entry not found', 404, 'DLQ_ENTRY_NOT_FOUND');
    }

    const membership = await prisma.organizationMember.findUnique({
      where: {
        userId_organizationId: {
          userId,
          organizationId: entry.queue.project.organizationId,
        },
      },
    });

    if (!membership) {
      throw new AppError('Access denied to this DLQ entry', 403, 'FORBIDDEN');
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

    return { entry, membership };
  }

  /**
   * List DLQ entries across authorized organizations with filtering and pagination.
   */
  static async list(userId: string, query: ListDLQQuery) {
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

    if (query.reason) {
      where.reason = query.reason;
    }

    if (query.fromCreatedAt || query.toCreatedAt) {
      where.createdAt = {};
      if (query.fromCreatedAt) where.createdAt.gte = new Date(query.fromCreatedAt);
      if (query.toCreatedAt) where.createdAt.lte = new Date(query.toCreatedAt);
    }

    if (query.search) {
      where.OR = [
        { failureReason: { contains: query.search, mode: 'insensitive' } },
        { errorCode: { contains: query.search, mode: 'insensitive' } },
        { job: { type: { contains: query.search, mode: 'insensitive' } } },
      ];
    }

    const skip = (query.page - 1) * query.limit;
    const orderBy: any = {};
    orderBy[query.sortBy] = query.sortOrder;

    const [items, total] = await Promise.all([
      prisma.deadLetterQueueEntry.findMany({
        where,
        skip,
        take: query.limit,
        orderBy,
        include: {
          queue: {
            select: {
              id: true,
              name: true,
              project: {
                select: {
                  id: true,
                  name: true,
                  organizationId: true,
                },
              },
            },
          },
          job: {
            select: {
              id: true,
              type: true,
              status: true,
              priority: true,
              payload: true,
              attemptCount: true,
              maxAttempts: true,
              createdAt: true,
              failedAt: true,
            },
          },
        },
      }),
      prisma.deadLetterQueueEntry.count({ where }),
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
   * Get single DLQ entry by ID.
   */
  static async getById(dlqId: string, userId: string) {
    const { entry } = await this.verifyDLQAccess(dlqId, userId);
    return entry;
  }

  /**
   * Manual DLQ Retry:
   * Moves job from DLQ back into QUEUED / SCHEDULED state, removes the DLQ entry,
   * resets worker locks, records audit logs, and allows worker execution.
   */
  static async retry(dlqId: string, userId: string, input: RetryDLQInput) {
    const { entry } = await this.verifyDLQAccess(dlqId, userId, Role.MEMBER);

    const now = new Date();
    const delayMs = input.delayMs ?? 0;
    const scheduledAt = delayMs > 0 ? new Date(now.getTime() + delayMs) : now;
    const nextStatus = delayMs > 100 ? JobStatus.SCHEDULED : JobStatus.QUEUED;

    const result = await prisma.$transaction(async (tx) => {
      // 1. Ensure Job still exists
      const job = await tx.job.findUnique({
        where: { id: entry.jobId },
      });

      if (!job) {
        throw new AppError('Associated job for this DLQ entry no longer exists', 404, 'JOB_NOT_FOUND');
      }

      // 2. Delete DLQ entry
      await tx.deadLetterQueueEntry.delete({
        where: { id: dlqId },
      });

      // 3. Update Job state
      const updatedJob = await tx.job.update({
        where: { id: job.id },
        data: {
          status: nextStatus,
          scheduledAt,
          claimedAt: null,
          startedAt: null,
          completedAt: null,
          failedAt: null,
          lockedByWorker: null,
          attemptCount: input.resetAttempts ? 0 : job.attemptCount,
        },
      });

      // 4. Create Job Log
      await tx.jobLog.create({
        data: {
          jobId: job.id,
          level: LogLevel.INFO,
          message: `Job manually re-queued from Dead Letter Queue by user (resetAttempts: ${input.resetAttempts})`,
          metadata: {
            dlqId,
            resetAttempts: input.resetAttempts,
            delayMs,
          },
        },
      });

      // 5. Record Audit log
      await tx.auditLog.create({
        data: {
          organizationId: entry.queue.project.organizationId,
          userId,
          action: 'DLQ_RETRY',
          resourceType: 'DeadLetterQueueEntry',
          resourceId: dlqId,
          metadata: {
            jobId: job.id,
            queueId: job.queueId,
            resetAttempts: input.resetAttempts,
            previousAttempts: job.attemptCount,
            status: nextStatus,
          },
        },
      });

      return updatedJob;
    });

    logger.info('DLQ_RETRY', {
      dlqId,
      jobId: entry.jobId,
      userId,
      resetAttempts: input.resetAttempts,
    });

    return {
      message: 'Job reprocessed from Dead Letter Queue successfully',
      job: result,
    };
  }

  /**
   * Delete DLQ entry and optionally mark the job CANCELLED.
   */
  static async delete(dlqId: string, userId: string) {
    const { entry } = await this.verifyDLQAccess(dlqId, userId, Role.MEMBER);

    await prisma.$transaction(async (tx) => {
      // 1. Delete DLQ Entry
      await tx.deadLetterQueueEntry.delete({
        where: { id: dlqId },
      });

      // 2. Mark job CANCELLED if still in DLQ
      await tx.job.updateMany({
        where: {
          id: entry.jobId,
          status: JobStatus.DLQ,
        },
        data: {
          status: JobStatus.CANCELLED,
          completedAt: new Date(),
        },
      });

      // 3. Record Audit Log
      await tx.auditLog.create({
        data: {
          organizationId: entry.queue.project.organizationId,
          userId,
          action: 'DLQ_DELETE',
          resourceType: 'DeadLetterQueueEntry',
          resourceId: dlqId,
          metadata: {
            jobId: entry.jobId,
            queueId: entry.queueId,
            failureReason: entry.failureReason,
          },
        },
      });
    });

    logger.info('DLQ_DELETE', {
      dlqId,
      jobId: entry.jobId,
      userId,
    });

    return {
      message: 'Dead letter queue entry deleted successfully',
      dlqId,
    };
  }
}
