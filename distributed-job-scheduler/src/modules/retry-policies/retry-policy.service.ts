import { prisma } from '../../config/database.js';
import { Role } from '../../types/index.js';
import { AppError } from '../../utils/response.js';
import {
  CreateRetryPolicyInput,
  UpdateRetryPolicyInput,
  ListRetryPoliciesQuery,
  PreviewRetryPolicyInput,
} from './retry-policy.schema.js';
import { AuditService } from '../audit/audit.service.js';
import { calculateRetrySchedule, calculateRetryDelay } from './retry-calculator.js';

export class RetryPolicyService {
  /**
   * List retry policies accessible to the user across their organizations.
   */
  static async listRetryPolicies(userId: string, query: ListRetryPoliciesQuery) {
    const page = query.page || 1;
    const limit = query.limit || 20;
    const skip = (page - 1) * limit;

    // Determine the user's accessible organization IDs
    const memberships = await prisma.organizationMember.findMany({
      where: { userId },
      select: { organizationId: true },
    });

    const userOrgIds = memberships.map((m) => m.organizationId);
    if (userOrgIds.length === 0) {
      return { total: 0, items: [], page, limit };
    }

    // Accessible project IDs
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
      whereClause.name = { contains: query.search, mode: 'insensitive' };
    }

    const [total, policies] = await Promise.all([
      prisma.retryPolicy.count({ where: whereClause }),
      prisma.retryPolicy.findMany({
        where: whereClause,
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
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
          _count: {
            select: {
              queues: true,
            },
          },
        },
      }),
    ]);

    const items = policies.map((p) => ({
      id: p.id,
      projectId: p.projectId,
      name: p.name,
      strategy: p.strategy,
      maxAttempts: p.maxAttempts,
      initialDelaySec: p.initialDelaySec,
      maxDelaySec: p.maxDelaySec,
      jitter: p.jitter,
      createdAt: p.createdAt,
      updatedAt: p.updatedAt,
      project: p.project,
      queuesCount: p._count.queues,
      calculatedSchedule: calculateRetrySchedule(
        {
          strategy: p.strategy,
          maxAttempts: p.maxAttempts,
          initialDelaySec: p.initialDelaySec,
          maxDelaySec: p.maxDelaySec,
          jitter: false,
        },
        Math.min(p.maxAttempts, 5)
      ),
    }));

    return { total, items, page, limit };
  }

  /**
   * Get single retry policy by ID.
   */
  static async getRetryPolicyById(policyId: string, userId: string) {
    const policy = await prisma.retryPolicy.findUnique({
      where: { id: policyId },
      include: {
        project: {
          include: {
            organization: true,
          },
        },
        queues: {
          select: {
            id: true,
            name: true,
            priority: true,
            concurrencyLimit: true,
            isPaused: true,
          },
        },
        _count: {
          select: {
            queues: true,
          },
        },
      },
    });

    if (!policy) {
      throw new AppError('Retry policy not found', 404, 'RETRY_POLICY_NOT_FOUND');
    }

    // Verify user has access to the project's organization
    const membership = await prisma.organizationMember.findUnique({
      where: {
        userId_organizationId: {
          userId,
          organizationId: policy.project.organizationId,
        },
      },
    });

    if (!membership) {
      throw new AppError('Access denied to this retry policy', 403, 'FORBIDDEN');
    }

    return {
      id: policy.id,
      projectId: policy.projectId,
      name: policy.name,
      strategy: policy.strategy,
      maxAttempts: policy.maxAttempts,
      initialDelaySec: policy.initialDelaySec,
      maxDelaySec: policy.maxDelaySec,
      jitter: policy.jitter,
      createdAt: policy.createdAt,
      updatedAt: policy.updatedAt,
      project: {
        id: policy.project.id,
        name: policy.project.name,
        slug: policy.project.slug,
        organizationId: policy.project.organizationId,
      },
      queues: policy.queues,
      queuesCount: policy._count.queues,
      calculatedSchedule: calculateRetrySchedule({
        strategy: policy.strategy,
        maxAttempts: policy.maxAttempts,
        initialDelaySec: policy.initialDelaySec,
        maxDelaySec: policy.maxDelaySec,
        jitter: false,
      }),
    };
  }

  /**
   * Create a new retry policy.
   */
  static async createRetryPolicy(userId: string, input: CreateRetryPolicyInput) {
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
        'Only Organization Owners and Admins can create retry policies',
        403,
        'INSUFFICIENT_PERMISSIONS'
      );
    }

    // Check for unique name within project
    const existing = await prisma.retryPolicy.findUnique({
      where: {
        projectId_name: {
          projectId: input.projectId,
          name: input.name,
        },
      },
    });

    if (existing) {
      throw new AppError(
        `Retry policy with name '${input.name}' already exists in this project`,
        409,
        'RETRY_POLICY_DUPLICATE_NAME'
      );
    }

    const policy = await prisma.retryPolicy.create({
      data: {
        projectId: input.projectId,
        name: input.name,
        strategy: input.strategy,
        maxAttempts: input.maxAttempts,
        initialDelaySec: input.initialDelaySec,
        maxDelaySec: input.maxDelaySec,
        jitter: input.jitter,
      },
      include: {
        project: {
          select: {
            id: true,
            name: true,
            organizationId: true,
          },
        },
      },
    });

    await AuditService.record({
      organizationId: project.organizationId,
      userId,
      action: 'RETRY_POLICY_CREATED',
      resourceType: 'RetryPolicy',
      resourceId: policy.id,
      metadata: {
        name: policy.name,
        strategy: policy.strategy,
        maxAttempts: policy.maxAttempts,
        initialDelaySec: policy.initialDelaySec,
        maxDelaySec: policy.maxDelaySec,
        jitter: policy.jitter,
      },
    });

    return {
      id: policy.id,
      projectId: policy.projectId,
      name: policy.name,
      strategy: policy.strategy,
      maxAttempts: policy.maxAttempts,
      initialDelaySec: policy.initialDelaySec,
      maxDelaySec: policy.maxDelaySec,
      jitter: policy.jitter,
      createdAt: policy.createdAt,
      updatedAt: policy.updatedAt,
      project: policy.project,
      calculatedSchedule: calculateRetrySchedule({
        strategy: policy.strategy,
        maxAttempts: policy.maxAttempts,
        initialDelaySec: policy.initialDelaySec,
        maxDelaySec: policy.maxDelaySec,
        jitter: false,
      }),
    };
  }

  /**
   * Update an existing retry policy.
   */
  static async updateRetryPolicy(policyId: string, userId: string, input: UpdateRetryPolicyInput) {
    const policy = await prisma.retryPolicy.findUnique({
      where: { id: policyId },
      include: { project: true },
    });

    if (!policy) {
      throw new AppError('Retry policy not found', 404, 'RETRY_POLICY_NOT_FOUND');
    }

    // Check RBAC permissions (OWNER or ADMIN)
    const membership = await prisma.organizationMember.findUnique({
      where: {
        userId_organizationId: {
          userId,
          organizationId: policy.project.organizationId,
        },
      },
    });

    if (!membership) {
      throw new AppError('Access denied', 403, 'FORBIDDEN');
    }

    if (membership.role !== Role.OWNER && membership.role !== Role.ADMIN) {
      throw new AppError(
        'Only Organization Owners and Admins can update retry policies',
        403,
        'INSUFFICIENT_PERMISSIONS'
      );
    }

    // If changing name, ensure uniqueness
    if (input.name && input.name !== policy.name) {
      const existing = await prisma.retryPolicy.findUnique({
        where: {
          projectId_name: {
            projectId: policy.projectId,
            name: input.name,
          },
        },
      });

      if (existing) {
        throw new AppError(
          `Retry policy with name '${input.name}' already exists in this project`,
          409,
          'RETRY_POLICY_DUPLICATE_NAME'
        );
      }
    }

    const updated = await prisma.retryPolicy.update({
      where: { id: policyId },
      data: {
        ...(input.name ? { name: input.name } : {}),
        ...(input.strategy ? { strategy: input.strategy } : {}),
        ...(input.maxAttempts !== undefined ? { maxAttempts: input.maxAttempts } : {}),
        ...(input.initialDelaySec !== undefined ? { initialDelaySec: input.initialDelaySec } : {}),
        ...(input.maxDelaySec !== undefined ? { maxDelaySec: input.maxDelaySec } : {}),
        ...(input.jitter !== undefined ? { jitter: input.jitter } : {}),
      },
      include: {
        project: {
          select: {
            id: true,
            name: true,
            organizationId: true,
          },
        },
      },
    });

    await AuditService.record({
      organizationId: policy.project.organizationId,
      userId,
      action: 'RETRY_POLICY_UPDATED',
      resourceType: 'RetryPolicy',
      resourceId: policyId,
      metadata: { changes: input },
    });

    return {
      id: updated.id,
      projectId: updated.projectId,
      name: updated.name,
      strategy: updated.strategy,
      maxAttempts: updated.maxAttempts,
      initialDelaySec: updated.initialDelaySec,
      maxDelaySec: updated.maxDelaySec,
      jitter: updated.jitter,
      createdAt: updated.createdAt,
      updatedAt: updated.updatedAt,
      project: updated.project,
      calculatedSchedule: calculateRetrySchedule({
        strategy: updated.strategy,
        maxAttempts: updated.maxAttempts,
        initialDelaySec: updated.initialDelaySec,
        maxDelaySec: updated.maxDelaySec,
        jitter: false,
      }),
    };
  }

  /**
   * Delete a retry policy.
   * Prevents deletion if any queues are currently assigned to this policy.
   */
  static async deleteRetryPolicy(policyId: string, userId: string) {
    const policy = await prisma.retryPolicy.findUnique({
      where: { id: policyId },
      include: {
        project: true,
        _count: {
          select: { queues: true },
        },
      },
    });

    if (!policy) {
      throw new AppError('Retry policy not found', 404, 'RETRY_POLICY_NOT_FOUND');
    }

    // Check RBAC permissions (OWNER or ADMIN)
    const membership = await prisma.organizationMember.findUnique({
      where: {
        userId_organizationId: {
          userId,
          organizationId: policy.project.organizationId,
        },
      },
    });

    if (!membership) {
      throw new AppError('Access denied', 403, 'FORBIDDEN');
    }

    if (membership.role !== Role.OWNER && membership.role !== Role.ADMIN) {
      throw new AppError(
        'Only Organization Owners and Admins can delete retry policies',
        403,
        'INSUFFICIENT_PERMISSIONS'
      );
    }

    // Prevent deletion if active queues are assigned to this retry policy
    if (policy._count.queues > 0) {
      throw new AppError(
        `Cannot delete retry policy '${policy.name}' because it is assigned to ${policy._count.queues} queue(s). Reassign or delete those queues first.`,
        400,
        'RETRY_POLICY_IN_USE'
      );
    }

    await prisma.retryPolicy.delete({
      where: { id: policyId },
    });

    await AuditService.record({
      organizationId: policy.project.organizationId,
      userId,
      action: 'RETRY_POLICY_DELETED',
      resourceType: 'RetryPolicy',
      resourceId: policyId,
      metadata: { name: policy.name, strategy: policy.strategy },
    });

    return { success: true, message: 'Retry policy deleted successfully' };
  }

  /**
   * Preview calculation schedule helper.
   */
  static previewCalculation(input: PreviewRetryPolicyInput) {
    const schedule = calculateRetrySchedule(
      {
        strategy: input.strategy,
        maxAttempts: input.maxAttempts,
        initialDelaySec: input.initialDelaySec,
        maxDelaySec: input.maxDelaySec,
        jitter: input.jitter,
        backoffMultiplier: input.backoffMultiplier,
      },
      input.maxAttempts
    );

    return {
      strategy: input.strategy,
      maxAttempts: input.maxAttempts,
      initialDelaySec: input.initialDelaySec,
      maxDelaySec: input.maxDelaySec,
      schedule,
    };
  }
}
