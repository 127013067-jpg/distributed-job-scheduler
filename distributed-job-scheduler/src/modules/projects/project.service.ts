import { prisma } from '../../config/database.js';
import { Role } from '../../types/index.js';
import { AppError } from '../../utils/response.js';
import { CreateProjectInput, UpdateProjectInput, ListProjectsQuery } from './project.schema.js';
import { AuditService } from '../audit/audit.service.js';

export class ProjectService {
  private static generateSlug(text: string): string {
    const baseSlug = text
      .toLowerCase()
      .trim()
      .replace(/[^\w\s-]/g, '')
      .replace(/[\s_-]+/g, '-')
      .replace(/^-+|-+$/g, '');
    const randomSuffix = Math.random().toString(36).substring(2, 6);
    return `${baseSlug}-${randomSuffix}`;
  }

  static async listProjects(userId: string, query: ListProjectsQuery) {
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

    const whereClause: any = {
      organizationId: query.organizationId
        ? { in: userOrgIds.includes(query.organizationId) ? [query.organizationId] : [] }
        : { in: userOrgIds },
    };

    if (query.search) {
      whereClause.OR = [
        { name: { contains: query.search, mode: 'insensitive' } },
        { description: { contains: query.search, mode: 'insensitive' } },
      ];
    }

    const [total, projects] = await Promise.all([
      prisma.project.count({ where: whereClause }),
      prisma.project.findMany({
        where: whereClause,
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
        include: {
          organization: {
            select: {
              id: true,
              name: true,
              slug: true,
            },
          },
          _count: {
            select: {
              queues: true,
              retryPolicies: true,
              scheduledJobs: true,
            },
          },
        },
      }),
    ]);

    const items = projects.map((p) => ({
      id: p.id,
      organizationId: p.organizationId,
      name: p.name,
      slug: p.slug,
      description: p.description,
      createdAt: p.createdAt,
      updatedAt: p.updatedAt,
      organization: p.organization,
      stats: {
        queuesCount: p._count.queues,
        retryPoliciesCount: p._count.retryPolicies,
        scheduledJobsCount: p._count.scheduledJobs,
      },
    }));

    return { total, items, page, limit };
  }

  static async createProject(userId: string, input: CreateProjectInput) {
    // Verify user role in organization
    const membership = await prisma.organizationMember.findUnique({
      where: {
        userId_organizationId: {
          userId,
          organizationId: input.organizationId,
        },
      },
    });

    if (!membership) {
      throw new AppError('Organization not found or you do not have access', 404, 'ORGANIZATION_NOT_FOUND');
    }

    if (membership.role !== Role.OWNER && membership.role !== Role.ADMIN) {
      throw new AppError('Only Organization Owners and Admins can create projects', 403, 'INSUFFICIENT_PERMISSIONS');
    }

    const slug = this.generateSlug(input.name);

    const project = await prisma.project.create({
      data: {
        organizationId: input.organizationId,
        name: input.name,
        slug,
        description: input.description || null,
      },
      include: {
        organization: {
          select: {
            id: true,
            name: true,
            slug: true,
          },
        },
      },
    });

    await AuditService.record({
      organizationId: input.organizationId,
      userId,
      action: 'PROJECT_CREATED',
      resourceType: 'Project',
      resourceId: project.id,
      metadata: { name: project.name, slug: project.slug },
    });

    return {
      id: project.id,
      organizationId: project.organizationId,
      name: project.name,
      slug: project.slug,
      description: project.description,
      createdAt: project.createdAt,
      updatedAt: project.updatedAt,
      organization: project.organization,
      stats: {
        queuesCount: 0,
        retryPoliciesCount: 0,
        scheduledJobsCount: 0,
      },
    };
  }

  static async getProjectById(projectId: string, userId: string) {
    const project = await prisma.project.findUnique({
      where: { id: projectId },
      include: {
        organization: {
          select: {
            id: true,
            name: true,
            slug: true,
          },
        },
        _count: {
          select: {
            queues: true,
            retryPolicies: true,
            scheduledJobs: true,
          },
        },
      },
    });

    if (!project) {
      throw new AppError('Project not found', 404, 'PROJECT_NOT_FOUND');
    }

    // Verify user is a member of the project's organization
    const membership = await prisma.organizationMember.findUnique({
      where: {
        userId_organizationId: {
          userId,
          organizationId: project.organizationId,
        },
      },
    });

    if (!membership) {
      throw new AppError('Access denied to this project', 403, 'FORBIDDEN');
    }

    return {
      id: project.id,
      organizationId: project.organizationId,
      name: project.name,
      slug: project.slug,
      description: project.description,
      createdAt: project.createdAt,
      updatedAt: project.updatedAt,
      organization: project.organization,
      currentUserRole: membership.role,
      stats: {
        queuesCount: project._count.queues,
        retryPoliciesCount: project._count.retryPolicies,
        scheduledJobsCount: project._count.scheduledJobs,
      },
    };
  }

  static async updateProject(projectId: string, userId: string, input: UpdateProjectInput) {
    const project = await prisma.project.findUnique({
      where: { id: projectId },
    });

    if (!project) {
      throw new AppError('Project not found', 404, 'PROJECT_NOT_FOUND');
    }

    const membership = await prisma.organizationMember.findUnique({
      where: {
        userId_organizationId: {
          userId,
          organizationId: project.organizationId,
        },
      },
    });

    if (!membership) {
      throw new AppError('Access denied to this project', 403, 'FORBIDDEN');
    }

    if (membership.role !== Role.OWNER && membership.role !== Role.ADMIN) {
      throw new AppError('Only Owners and Admins can update projects', 403, 'INSUFFICIENT_PERMISSIONS');
    }

    const updated = await prisma.project.update({
      where: { id: projectId },
      data: {
        ...(input.name ? { name: input.name } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
      },
      include: {
        organization: {
          select: {
            id: true,
            name: true,
            slug: true,
          },
        },
        _count: {
          select: {
            queues: true,
            retryPolicies: true,
            scheduledJobs: true,
          },
        },
      },
    });

    await AuditService.record({
      organizationId: project.organizationId,
      userId,
      action: 'PROJECT_UPDATED',
      resourceType: 'Project',
      resourceId: projectId,
      metadata: { changes: input },
    });

    return {
      id: updated.id,
      organizationId: updated.organizationId,
      name: updated.name,
      slug: updated.slug,
      description: updated.description,
      createdAt: updated.createdAt,
      updatedAt: updated.updatedAt,
      organization: updated.organization,
      stats: {
        queuesCount: updated._count.queues,
        retryPoliciesCount: updated._count.retryPolicies,
        scheduledJobsCount: updated._count.scheduledJobs,
      },
    };
  }

  static async deleteProject(projectId: string, userId: string) {
    const project = await prisma.project.findUnique({
      where: { id: projectId },
    });

    if (!project) {
      throw new AppError('Project not found', 404, 'PROJECT_NOT_FOUND');
    }

    const membership = await prisma.organizationMember.findUnique({
      where: {
        userId_organizationId: {
          userId,
          organizationId: project.organizationId,
        },
      },
    });

    if (!membership) {
      throw new AppError('Access denied to this project', 403, 'FORBIDDEN');
    }

    if (membership.role !== Role.OWNER && membership.role !== Role.ADMIN) {
      throw new AppError('Only Owners and Admins can delete projects', 403, 'INSUFFICIENT_PERMISSIONS');
    }

    await prisma.project.delete({
      where: { id: projectId },
    });

    await AuditService.record({
      organizationId: project.organizationId,
      userId,
      action: 'PROJECT_DELETED',
      resourceType: 'Project',
      resourceId: projectId,
      metadata: { name: project.name, slug: project.slug },
    });

    return { success: true, message: 'Project deleted successfully' };
  }
}
