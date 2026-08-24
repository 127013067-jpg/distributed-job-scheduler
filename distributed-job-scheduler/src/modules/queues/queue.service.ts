import { prisma } from '../../config/database.js';
import { Role, JobStatus, ExecutionStatus } from '../../types/index.js';
import { AppError } from '../../utils/response.js';
import { CreateQueueInput, UpdateQueueInput, ListQueuesQuery } from './queue.schema.js';
import { AuditService } from '../audit/audit.service.js';

export class QueueService {
  /**
   * List all queues across projects accessible to the user.
   */
  static async listQueues(userId: string, query: ListQueuesQuery) {
    const page = query.page || 1;
    const limit = query.limit || 20;
    const skip = (page - 1) * limit;

    // Get accessible organization IDs
    const memberships = await prisma.organizationMember.findMany({
      where: { userId },
      select: { organizationId: true },
    });

    const userOrgIds = memberships.map((m) => m.organizationId);
    if (userOrgIds.length === 0) {
      return { total: 0, items: [], page, limit };
    }

    // Get accessible project IDs
    const accessibleProjects = await prisma.project.findMany({
      where: {
        organizationId: query.organizationId
          ? { in: userOrgIds.includes(query.organizationId) ? [query.organizationId] : [] }
          : { in: userOrgIds },
      },
      select: { id: true },
    });

    const projectIds = accessibleProjects.map((p) => p.id);
    if (projectIds.length === 0) {
      return { total: 0, items: [], page, limit };
    }

    const whereClause: any = {
      projectId: query.projectId
        ? { in: projectIds.includes(query.projectId) ? [query.projectId] : [] }
        : { in: projectIds },
    };

    if (query.search) {
      whereClause.OR = [
        { name: { contains: query.search, mode: 'insensitive' } },
        { description: { contains: query.search, mode: 'insensitive' } },
      ];
    }

    if (query.isPaused !== undefined) {
      whereClause.isPaused = query.isPaused;
    }

    const [total, queues] = await Promise.all([
      prisma.queue.count({ where: whereClause }),
      prisma.queue.findMany({
        where: whereClause,
        skip,
        take: limit,
        orderBy: [{ priority: 'desc' }, { createdAt: 'desc' }],
        include: {
          project: {
            select: {
              id: true,
              name: true,
              slug: true,
              organizationId: true,
              organization: {
                select: {
                  id: true,
                  name: true,
                  slug: true,
                },
              },
            },
          },
          retryPolicy: {
            select: {
              id: true,
              name: true,
              strategy: true,
              maxAttempts: true,
              initialDelaySec: true,
              maxDelaySec: true,
              jitter: true,
            },
          },
          _count: {
            select: {
              jobs: true,
              dlqEntries: true,
              scheduledJobs: true,
            },
          },
        },
      }),
    ]);

    // Fetch active job counts per queue in a single batch query
    const queueIds = queues.map((q) => q.id);
    const activeJobCounts = await prisma.job.groupBy({
      by: ['queueId'],
      where: {
        queueId: { in: queueIds },
        status: { in: [JobStatus.CLAIMED, JobStatus.RUNNING] },
      },
      _count: {
        id: true,
      },
    });

    const activeMap = new Map<string, number>();
    activeJobCounts.forEach((item) => {
      activeMap.set(item.queueId, item._count.id);
    });

    const items = queues.map((q) => {
      const activeJobs = activeMap.get(q.id) || 0;
      const concurrencyUtilization =
        q.concurrencyLimit > 0
          ? Math.min(100, Math.round((activeJobs / q.concurrencyLimit) * 100))
          : 0;

      return {
        id: q.id,
        projectId: q.projectId,
        name: q.name,
        description: q.description,
        priority: q.priority,
        concurrencyLimit: q.concurrencyLimit,
        isPaused: q.isPaused,
        rateLimitMax: q.rateLimitMax,
        rateLimitWindowMs: q.rateLimitWindowMs,
        createdAt: q.createdAt,
        updatedAt: q.updatedAt,
        project: q.project,
        retryPolicy: q.retryPolicy,
        stats: {
          totalJobs: q._count.jobs,
          activeJobs,
          concurrencyUtilizationPercent: concurrencyUtilization,
          dlqJobs: q._count.dlqEntries,
          scheduledJobs: q._count.scheduledJobs,
        },
      };
    });

    return { total, items, page, limit };
  }

  /**
   * Get single queue by ID.
   */
  static async getQueueById(queueId: string, userId: string) {
    const queue = await prisma.queue.findUnique({
      where: { id: queueId },
      include: {
        project: {
          include: {
            organization: true,
          },
        },
        retryPolicy: true,
        _count: {
          select: {
            jobs: true,
            dlqEntries: true,
            scheduledJobs: true,
          },
        },
      },
    });

    if (!queue) {
      throw new AppError('Queue not found', 404, 'QUEUE_NOT_FOUND');
    }

    // Verify user belongs to the project's organization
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

    // Compute active jobs from DB
    const activeJobs = await this.getQueueActiveJobCount(queue.id);
    const concurrencyUtilization =
      queue.concurrencyLimit > 0
        ? Math.min(100, Math.round((activeJobs / queue.concurrencyLimit) * 100))
        : 0;

    return {
      id: queue.id,
      projectId: queue.projectId,
      name: queue.name,
      description: queue.description,
      priority: queue.priority,
      concurrencyLimit: queue.concurrencyLimit,
      isPaused: queue.isPaused,
      rateLimitMax: queue.rateLimitMax,
      rateLimitWindowMs: queue.rateLimitWindowMs,
      createdAt: queue.createdAt,
      updatedAt: queue.updatedAt,
      project: {
        id: queue.project.id,
        name: queue.project.name,
        slug: queue.project.slug,
        organizationId: queue.project.organizationId,
      },
      retryPolicy: queue.retryPolicy,
      currentUserRole: membership.role,
      stats: {
        totalJobs: queue._count.jobs,
        activeJobs,
        concurrencyUtilizationPercent: concurrencyUtilization,
        dlqJobs: queue._count.dlqEntries,
        scheduledJobs: queue._count.scheduledJobs,
      },
    };
  }

  /**
   * Create a new queue.
   */
  static async createQueue(userId: string, input: CreateQueueInput) {
    const project = await prisma.project.findUnique({
      where: { id: input.projectId },
    });

    if (!project) {
      throw new AppError('Project not found', 404, 'PROJECT_NOT_FOUND');
    }

    // Check RBAC permissions (OWNER or ADMIN)
    const membership = await prisma.organizationMember.findUnique({
      where: {
        userId_organizationId: {
          userId,
          organizationId: project.organizationId,
        },
      },
    });

    if (!membership) {
      throw new AppError('Access denied to project organization', 403, 'FORBIDDEN');
    }

    if (membership.role !== Role.OWNER && membership.role !== Role.ADMIN) {
      throw new AppError(
        'Only Organization Owners and Admins can create queues',
        403,
        'INSUFFICIENT_PERMISSIONS'
      );
    }

    // If retryPolicyId is provided, verify it belongs to the same project
    if (input.retryPolicyId) {
      const policy = await prisma.retryPolicy.findUnique({
        where: { id: input.retryPolicyId },
      });

      if (!policy || policy.projectId !== input.projectId) {
        throw new AppError(
          'Specified retry policy does not exist or does not belong to this project',
          400,
          'INVALID_RETRY_POLICY'
        );
      }
    }

    // Check for duplicate queue name in project
    const existing = await prisma.queue.findUnique({
      where: {
        projectId_name: {
          projectId: input.projectId,
          name: input.name,
        },
      },
    });

    if (existing) {
      throw new AppError(
        `Queue with name '${input.name}' already exists in this project`,
        409,
        'QUEUE_DUPLICATE_NAME'
      );
    }

    const queue = await prisma.queue.create({
      data: {
        projectId: input.projectId,
        name: input.name,
        description: input.description || null,
        priority: input.priority ?? 0,
        concurrencyLimit: input.concurrencyLimit ?? 10,
        retryPolicyId: input.retryPolicyId || null,
        isPaused: input.isPaused ?? false,
        rateLimitMax: input.rateLimitMax || null,
        rateLimitWindowMs: input.rateLimitWindowMs || null,
      },
      include: {
        project: {
          select: {
            id: true,
            name: true,
            organizationId: true,
          },
        },
        retryPolicy: true,
      },
    });

    await AuditService.record({
      organizationId: project.organizationId,
      userId,
      action: 'QUEUE_CREATED',
      resourceType: 'Queue',
      resourceId: queue.id,
      metadata: {
        name: queue.name,
        priority: queue.priority,
        concurrencyLimit: queue.concurrencyLimit,
        retryPolicyId: queue.retryPolicyId,
      },
    });

    return {
      id: queue.id,
      projectId: queue.projectId,
      name: queue.name,
      description: queue.description,
      priority: queue.priority,
      concurrencyLimit: queue.concurrencyLimit,
      isPaused: queue.isPaused,
      rateLimitMax: queue.rateLimitMax,
      rateLimitWindowMs: queue.rateLimitWindowMs,
      createdAt: queue.createdAt,
      updatedAt: queue.updatedAt,
      project: queue.project,
      retryPolicy: queue.retryPolicy,
      stats: {
        totalJobs: 0,
        activeJobs: 0,
        concurrencyUtilizationPercent: 0,
        dlqJobs: 0,
        scheduledJobs: 0,
      },
    };
  }

  /**
   * Update an existing queue.
   */
  static async updateQueue(queueId: string, userId: string, input: UpdateQueueInput) {
    const queue = await prisma.queue.findUnique({
      where: { id: queueId },
      include: { project: true },
    });

    if (!queue) {
      throw new AppError('Queue not found', 404, 'QUEUE_NOT_FOUND');
    }

    // Check RBAC permissions (OWNER or ADMIN)
    const membership = await prisma.organizationMember.findUnique({
      where: {
        userId_organizationId: {
          userId,
          organizationId: queue.project.organizationId,
        },
      },
    });

    if (!membership) {
      throw new AppError('Access denied', 403, 'FORBIDDEN');
    }

    if (membership.role !== Role.OWNER && membership.role !== Role.ADMIN) {
      throw new AppError(
        'Only Organization Owners and Admins can update queues',
        403,
        'INSUFFICIENT_PERMISSIONS'
      );
    }

    // If changing name, ensure uniqueness
    if (input.name && input.name !== queue.name) {
      const existing = await prisma.queue.findUnique({
        where: {
          projectId_name: {
            projectId: queue.projectId,
            name: input.name,
          },
        },
      });

      if (existing) {
        throw new AppError(
          `Queue with name '${input.name}' already exists in this project`,
          409,
          'QUEUE_DUPLICATE_NAME'
        );
      }
    }

    // If changing retry policy, verify it belongs to the same project
    if (input.retryPolicyId !== undefined) {
      if (input.retryPolicyId !== null) {
        const policy = await prisma.retryPolicy.findUnique({
          where: { id: input.retryPolicyId },
        });

        if (!policy || policy.projectId !== queue.projectId) {
          throw new AppError(
            'Specified retry policy does not exist or does not belong to this project',
            400,
            'INVALID_RETRY_POLICY'
          );
        }
      }
    }

    const updated = await prisma.queue.update({
      where: { id: queueId },
      data: {
        ...(input.name ? { name: input.name } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.priority !== undefined ? { priority: input.priority } : {}),
        ...(input.concurrencyLimit !== undefined ? { concurrencyLimit: input.concurrencyLimit } : {}),
        ...(input.retryPolicyId !== undefined ? { retryPolicyId: input.retryPolicyId } : {}),
        ...(input.rateLimitMax !== undefined ? { rateLimitMax: input.rateLimitMax } : {}),
        ...(input.rateLimitWindowMs !== undefined ? { rateLimitWindowMs: input.rateLimitWindowMs } : {}),
      },
      include: {
        project: {
          select: {
            id: true,
            name: true,
            organizationId: true,
          },
        },
        retryPolicy: true,
      },
    });

    await AuditService.record({
      organizationId: queue.project.organizationId,
      userId,
      action: 'QUEUE_UPDATED',
      resourceType: 'Queue',
      resourceId: queueId,
      metadata: { changes: input },
    });

    const activeJobs = await this.getQueueActiveJobCount(queueId);
    const concurrencyUtilization =
      updated.concurrencyLimit > 0
        ? Math.min(100, Math.round((activeJobs / updated.concurrencyLimit) * 100))
        : 0;

    return {
      id: updated.id,
      projectId: updated.projectId,
      name: updated.name,
      description: updated.description,
      priority: updated.priority,
      concurrencyLimit: updated.concurrencyLimit,
      isPaused: updated.isPaused,
      rateLimitMax: updated.rateLimitMax,
      rateLimitWindowMs: updated.rateLimitWindowMs,
      createdAt: updated.createdAt,
      updatedAt: updated.updatedAt,
      project: updated.project,
      retryPolicy: updated.retryPolicy,
      stats: {
        activeJobs,
        concurrencyUtilizationPercent: concurrencyUtilization,
      },
    };
  }

  /**
   * Delete a queue.
   */
  static async deleteQueue(queueId: string, userId: string) {
    const queue = await prisma.queue.findUnique({
      where: { id: queueId },
      include: { project: true },
    });

    if (!queue) {
      throw new AppError('Queue not found', 404, 'QUEUE_NOT_FOUND');
    }

    // Check RBAC permissions (OWNER or ADMIN)
    const membership = await prisma.organizationMember.findUnique({
      where: {
        userId_organizationId: {
          userId,
          organizationId: queue.project.organizationId,
        },
      },
    });

    if (!membership) {
      throw new AppError('Access denied', 403, 'FORBIDDEN');
    }

    if (membership.role !== Role.OWNER && membership.role !== Role.ADMIN) {
      throw new AppError(
        'Only Organization Owners and Admins can delete queues',
        403,
        'INSUFFICIENT_PERMISSIONS'
      );
    }

    // Check if there are active running or claimed jobs
    const activeJobsCount = await this.getQueueActiveJobCount(queueId);
    if (activeJobsCount > 0) {
      throw new AppError(
        `Cannot delete queue '${queue.name}' because ${activeJobsCount} job(s) are currently in progress. Drain or cancel active jobs first.`,
        400,
        'QUEUE_HAS_ACTIVE_JOBS'
      );
    }

    await prisma.queue.delete({
      where: { id: queueId },
    });

    await AuditService.record({
      organizationId: queue.project.organizationId,
      userId,
      action: 'QUEUE_DELETED',
      resourceType: 'Queue',
      resourceId: queueId,
      metadata: { name: queue.name, projectId: queue.projectId },
    });

    return { success: true, message: 'Queue deleted successfully' };
  }

  /**
   * Pause queue execution.
   */
  static async pauseQueue(queueId: string, userId: string) {
    const queue = await prisma.queue.findUnique({
      where: { id: queueId },
      include: { project: true },
    });

    if (!queue) {
      throw new AppError('Queue not found', 404, 'QUEUE_NOT_FOUND');
    }

    // Check RBAC permissions (OWNER or ADMIN)
    const membership = await prisma.organizationMember.findUnique({
      where: {
        userId_organizationId: {
          userId,
          organizationId: queue.project.organizationId,
        },
      },
    });

    if (!membership) {
      throw new AppError('Access denied', 403, 'FORBIDDEN');
    }

    if (membership.role !== Role.OWNER && membership.role !== Role.ADMIN) {
      throw new AppError(
        'Only Organization Owners and Admins can pause queues',
        403,
        'INSUFFICIENT_PERMISSIONS'
      );
    }

    if (queue.isPaused) {
      return {
        id: queue.id,
        isPaused: true,
        message: 'Queue is already paused',
      };
    }

    const updated = await prisma.queue.update({
      where: { id: queueId },
      data: { isPaused: true },
    });

    await AuditService.record({
      organizationId: queue.project.organizationId,
      userId,
      action: 'QUEUE_PAUSED',
      resourceType: 'Queue',
      resourceId: queueId,
      metadata: { previousState: false, newState: true },
    });

    return {
      id: updated.id,
      name: updated.name,
      isPaused: updated.isPaused,
      message: 'Queue paused successfully. No new jobs will be dispatched.',
    };
  }

  /**
   * Resume queue execution.
   */
  static async resumeQueue(queueId: string, userId: string) {
    const queue = await prisma.queue.findUnique({
      where: { id: queueId },
      include: { project: true },
    });

    if (!queue) {
      throw new AppError('Queue not found', 404, 'QUEUE_NOT_FOUND');
    }

    // Check RBAC permissions (OWNER or ADMIN)
    const membership = await prisma.organizationMember.findUnique({
      where: {
        userId_organizationId: {
          userId,
          organizationId: queue.project.organizationId,
        },
      },
    });

    if (!membership) {
      throw new AppError('Access denied', 403, 'FORBIDDEN');
    }

    if (membership.role !== Role.OWNER && membership.role !== Role.ADMIN) {
      throw new AppError(
        'Only Organization Owners and Admins can resume queues',
        403,
        'INSUFFICIENT_PERMISSIONS'
      );
    }

    if (!queue.isPaused) {
      return {
        id: queue.id,
        isPaused: false,
        message: 'Queue is already active',
      };
    }

    const updated = await prisma.queue.update({
      where: { id: queueId },
      data: { isPaused: false },
    });

    await AuditService.record({
      organizationId: queue.project.organizationId,
      userId,
      action: 'QUEUE_RESUMED',
      resourceType: 'Queue',
      resourceId: queueId,
      metadata: { previousState: true, newState: false },
    });

    return {
      id: updated.id,
      name: updated.name,
      isPaused: updated.isPaused,
      message: 'Queue resumed successfully. Job processing resumed.',
    };
  }

  /**
   * Returns current count of active (CLAIMED or RUNNING) jobs in the queue.
   * Database is strictly the single source of truth (no in-memory counters).
   */
  static async getQueueActiveJobCount(queueId: string): Promise<number> {
    return await prisma.job.count({
      where: {
        queueId,
        status: { in: [JobStatus.CLAIMED, JobStatus.RUNNING] },
      },
    });
  }

  /**
   * Checks if queue is eligible to accept more jobs based on concurrency limit and pause state.
   * Returns complete diagnostic snapshot.
   */
  static async canQueueAcceptJob(queueId: string): Promise<{
    allowed: boolean;
    currentActive: number;
    limit: number;
    isPaused: boolean;
    reason?: string;
  }> {
    const queue = await prisma.queue.findUnique({
      where: { id: queueId },
      select: { isPaused: true, concurrencyLimit: true },
    });

    if (!queue) {
      return {
        allowed: false,
        currentActive: 0,
        limit: 0,
        isPaused: true,
        reason: 'Queue does not exist',
      };
    }

    if (queue.isPaused) {
      return {
        allowed: false,
        currentActive: 0,
        limit: queue.concurrencyLimit,
        isPaused: true,
        reason: 'Queue is paused',
      };
    }

    const currentActive = await this.getQueueActiveJobCount(queueId);
    const allowed = currentActive < queue.concurrencyLimit;

    return {
      allowed,
      currentActive,
      limit: queue.concurrencyLimit,
      isPaused: false,
      reason: allowed ? undefined : `Concurrency limit of ${queue.concurrencyLimit} reached`,
    };
  }

  /**
   * Computes comprehensive, high-performance aggregated statistics for a queue.
   */
  static async getQueueStats(queueId: string, userId: string) {
    const queue = await prisma.queue.findUnique({
      where: { id: queueId },
      include: {
        project: {
          include: { organization: true },
        },
        retryPolicy: true,
      },
    });

    if (!queue) {
      throw new AppError('Queue not found', 404, 'QUEUE_NOT_FOUND');
    }

    // Verify user membership
    const membership = await prisma.organizationMember.findUnique({
      where: {
        userId_organizationId: {
          userId,
          organizationId: queue.project.organizationId,
        },
      },
    });

    if (!membership) {
      throw new AppError('Access denied to queue statistics', 403, 'FORBIDDEN');
    }

    // Execute parallel aggregation queries
    const [statusCounts, dlqCount, executionStats] = await Promise.all([
      // Count jobs grouped by status
      prisma.job.groupBy({
        by: ['status'],
        where: { queueId },
        _count: { id: true },
      }),
      // Count DLQ entries
      prisma.deadLetterQueueEntry.count({
        where: { queueId },
      }),
      // Calculate average execution duration from completed executions
      prisma.jobExecution.aggregate({
        where: {
          job: { queueId },
          status: ExecutionStatus.COMPLETED,
          durationMs: { not: null },
        },
        _avg: { durationMs: true },
        _min: { durationMs: true },
        _max: { durationMs: true },
        _count: { id: true },
      }),
    ]);

    // Build status breakdown map
    const countsMap: Record<JobStatus, number> = {
      [JobStatus.SCHEDULED]: 0,
      [JobStatus.QUEUED]: 0,
      [JobStatus.CLAIMED]: 0,
      [JobStatus.RUNNING]: 0,
      [JobStatus.COMPLETED]: 0,
      [JobStatus.FAILED]: 0,
      [JobStatus.DLQ]: 0,
      [JobStatus.CANCELLED]: 0,
    };

    let totalJobs = 0;
    statusCounts.forEach((item) => {
      countsMap[item.status] = item._count.id;
      totalJobs += item._count.id;
    });

    const activeJobs = countsMap[JobStatus.CLAIMED] + countsMap[JobStatus.RUNNING];
    const concurrencyUtilization =
      queue.concurrencyLimit > 0
        ? Math.min(100, Math.round((activeJobs / queue.concurrencyLimit) * 100))
        : 0;

    const finishedJobs = countsMap[JobStatus.COMPLETED] + countsMap[JobStatus.FAILED] + countsMap[JobStatus.DLQ];
    const successRatePercent =
      finishedJobs > 0
        ? Math.round((countsMap[JobStatus.COMPLETED] / finishedJobs) * 1000) / 10
        : 100.0;

    return {
      queueId: queue.id,
      queueName: queue.name,
      isPaused: queue.isPaused,
      priority: queue.priority,
      concurrencyLimit: queue.concurrencyLimit,
      concurrencyUtilizationPercent: concurrencyUtilization,
      summary: {
        totalJobs,
        activeJobs,
        pendingJobs: countsMap[JobStatus.QUEUED] + countsMap[JobStatus.SCHEDULED],
        completedJobs: countsMap[JobStatus.COMPLETED],
        failedJobs: countsMap[JobStatus.FAILED],
        dlqJobs: dlqCount,
        cancelledJobs: countsMap[JobStatus.CANCELLED],
        successRatePercent,
      },
      statusBreakdown: countsMap,
      performance: {
        avgExecutionDurationMs: executionStats._avg.durationMs
          ? Math.round(executionStats._avg.durationMs)
          : null,
        minExecutionDurationMs: executionStats._min.durationMs ?? null,
        maxExecutionDurationMs: executionStats._max.durationMs ?? null,
        totalCompletedExecutions: executionStats._count.id,
      },
    };
  }
}
