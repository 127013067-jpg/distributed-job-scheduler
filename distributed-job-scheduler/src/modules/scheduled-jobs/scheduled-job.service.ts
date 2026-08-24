import { prisma } from '../../config/database.js';
import { Role } from '../../types/index.js';
import { AppError } from '../../utils/response.js';
import { AuditService } from '../audit/audit.service.js';
import {
  CreateScheduledJobInput,
  UpdateScheduledJobInput,
  ListScheduledJobsQuery,
  calculateNextRun,
} from './scheduled-job.schema.js';

export class ScheduledJobService {
  /**
   * Verify access to scheduled job based on organization membership.
   */
  private static async verifyAccess(
    scheduledJobId: string,
    userId: string,
    minRole?: Role
  ) {
    const scheduledJob = await prisma.scheduledJob.findUnique({
      where: { id: scheduledJobId },
      include: {
        project: {
          include: {
            organization: true,
          },
        },
        queue: true,
      },
    });

    if (!scheduledJob) {
      throw new AppError('Scheduled job not found', 404, 'SCHEDULED_JOB_NOT_FOUND');
    }

    const membership = await prisma.organizationMember.findUnique({
      where: {
        userId_organizationId: {
          userId,
          organizationId: scheduledJob.project.organizationId,
        },
      },
    });

    if (!membership) {
      throw new AppError('Access denied to this scheduled job', 403, 'FORBIDDEN');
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

    return { scheduledJob, membership };
  }

  /**
   * Create a new recurring scheduled cron job.
   */
  static async createScheduledJob(userId: string, input: CreateScheduledJobInput) {
    // 1. Verify Project and Queue
    const queue = await prisma.queue.findUnique({
      where: { id: input.queueId },
      include: {
        project: {
          include: {
            organization: true,
          },
        },
      },
    });

    if (!queue) {
      throw new AppError('Queue not found', 404, 'QUEUE_NOT_FOUND');
    }

    if (queue.projectId !== input.projectId) {
      throw new AppError(
        'Queue does not belong to specified project',
        400,
        'QUEUE_PROJECT_MISMATCH'
      );
    }

    // 2. Check user membership in Organization
    const membership = await prisma.organizationMember.findUnique({
      where: {
        userId_organizationId: {
          userId,
          organizationId: queue.project.organizationId,
        },
      },
    });

    if (!membership) {
      throw new AppError('Access denied to this project', 403, 'FORBIDDEN');
    }

    // 3. Compute initial nextRunAt
    const nextRunAt = calculateNextRun(input.cronSpec, input.timezone || 'UTC');

    // 4. Create in database
    const scheduledJob = await prisma.scheduledJob.create({
      data: {
        projectId: input.projectId,
        queueId: input.queueId,
        name: input.name,
        type: input.type,
        payload: input.payload,
        cronSpec: input.cronSpec,
        timezone: input.timezone || 'UTC',
        priority: input.priority ?? 5,
        maxAttempts: input.maxAttempts ?? 3,
        isActive: input.isActive ?? true,
        nextRunAt,
      },
    });

    // 5. Record audit log
    await AuditService.record({
      organizationId: queue.project.organizationId,
      userId,
      action: 'SCHEDULE_CREATED',
      resourceType: 'ScheduledJob',
      resourceId: scheduledJob.id,
      metadata: {
        name: scheduledJob.name,
        cronSpec: scheduledJob.cronSpec,
        timezone: scheduledJob.timezone,
        queueId: scheduledJob.queueId,
        nextRunAt: scheduledJob.nextRunAt,
      },
    });

    return scheduledJob;
  }

  /**
   * List scheduled jobs across authorized organizations.
   */
  static async listScheduledJobs(userId: string, query: ListScheduledJobsQuery) {
    const memberships = await prisma.organizationMember.findMany({
      where: { userId },
      select: { organizationId: true },
    });

    const userOrgIds = memberships.map((m) => m.organizationId);
    if (userOrgIds.length === 0) {
      return { items: [], total: 0, page: query.page, limit: query.limit, totalPages: 0 };
    }

    const where: any = {
      project: {
        organizationId: query.organizationId
          ? { in: userOrgIds.filter((id) => id === query.organizationId) }
          : { in: userOrgIds },
      },
    };

    if (query.projectId) {
      where.projectId = query.projectId;
    }

    if (query.queueId) {
      where.queueId = query.queueId;
    }

    if (query.isActive !== undefined) {
      where.isActive = query.isActive;
    }

    if (query.search) {
      where.OR = [
        { name: { contains: query.search, mode: 'insensitive' } },
        { cronSpec: { contains: query.search, mode: 'insensitive' } },
        { type: { contains: query.search, mode: 'insensitive' } },
      ];
    }

    const skip = (query.page - 1) * query.limit;

    const [items, total] = await Promise.all([
      prisma.scheduledJob.findMany({
        where,
        skip,
        take: query.limit,
        orderBy: { createdAt: 'desc' },
        include: {
          project: {
            select: { id: true, name: true, slug: true },
          },
          queue: {
            select: { id: true, name: true, isPaused: true },
          },
        },
      }),
      prisma.scheduledJob.count({ where }),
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
   * Get scheduled job details by ID.
   */
  static async getScheduledJobById(id: string, userId: string) {
    const { scheduledJob } = await this.verifyAccess(id, userId);
    return scheduledJob;
  }

  /**
   * Update scheduled job parameters.
   */
  static async updateScheduledJob(id: string, userId: string, input: UpdateScheduledJobInput) {
    const { scheduledJob } = await this.verifyAccess(id, userId, Role.MEMBER);

    let nextRunAt = scheduledJob.nextRunAt;
    const cronSpec = input.cronSpec ?? scheduledJob.cronSpec;
    const timezone = input.timezone ?? scheduledJob.timezone;

    // Recalculate nextRunAt if cron or timezone modified
    if (input.cronSpec || input.timezone) {
      nextRunAt = calculateNextRun(cronSpec, timezone);
    }

    const updated = await prisma.scheduledJob.update({
      where: { id },
      data: {
        name: input.name,
        type: input.type,
        payload: input.payload,
        cronSpec: input.cronSpec,
        timezone: input.timezone,
        priority: input.priority,
        maxAttempts: input.maxAttempts,
        isActive: input.isActive,
        nextRunAt,
      },
    });

    // Record audit log
    await AuditService.record({
      organizationId: scheduledJob.project.organizationId,
      userId,
      action: 'SCHEDULE_UPDATED',
      resourceType: 'ScheduledJob',
      resourceId: updated.id,
      metadata: {
        cronSpec: updated.cronSpec,
        isActive: updated.isActive,
        nextRunAt: updated.nextRunAt,
      },
    });

    return updated;
  }

  /**
   * Delete a recurring scheduled job.
   */
  static async deleteScheduledJob(id: string, userId: string) {
    const { scheduledJob } = await this.verifyAccess(id, userId, Role.ADMIN);

    await prisma.scheduledJob.delete({
      where: { id },
    });

    await AuditService.record({
      organizationId: scheduledJob.project.organizationId,
      userId,
      action: 'SCHEDULE_DELETED',
      resourceType: 'ScheduledJob',
      resourceId: id,
      metadata: {
        name: scheduledJob.name,
      },
    });

    return { message: 'Scheduled job deleted successfully' };
  }

  /**
   * Pause recurring cron schedule.
   */
  static async pauseScheduledJob(id: string, userId: string) {
    const { scheduledJob } = await this.verifyAccess(id, userId, Role.MEMBER);

    const updated = await prisma.scheduledJob.update({
      where: { id },
      data: { isActive: false },
    });

    await AuditService.record({
      organizationId: scheduledJob.project.organizationId,
      userId,
      action: 'SCHEDULE_PAUSED',
      resourceType: 'ScheduledJob',
      resourceId: id,
    });

    return updated;
  }

  /**
   * Resume recurring cron schedule and compute fresh nextRunAt.
   */
  static async resumeScheduledJob(id: string, userId: string) {
    const { scheduledJob } = await this.verifyAccess(id, userId, Role.MEMBER);

    const nextRunAt = calculateNextRun(scheduledJob.cronSpec, scheduledJob.timezone);

    const updated = await prisma.scheduledJob.update({
      where: { id },
      data: {
        isActive: true,
        nextRunAt,
      },
    });

    await AuditService.record({
      organizationId: scheduledJob.project.organizationId,
      userId,
      action: 'SCHEDULE_RESUMED',
      resourceType: 'ScheduledJob',
      resourceId: id,
      metadata: {
        nextRunAt,
      },
    });

    return updated;
  }
}
