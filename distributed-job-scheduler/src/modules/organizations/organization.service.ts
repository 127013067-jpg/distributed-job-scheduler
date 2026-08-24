import { prisma } from '../../config/database.js';
import { Role } from '../../types/index.js';
import { AppError } from '../../utils/response.js';
import { CreateOrganizationInput, AddMemberInput, UpdateMemberRoleInput } from './organization.schema.js';
import { AuditService } from '../audit/audit.service.js';

export class OrganizationService {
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

  static async listUserOrganizations(userId: string) {
    const memberships = await prisma.organizationMember.findMany({
      where: { userId },
      include: {
        organization: {
          include: {
            _count: {
              select: {
                projects: true,
                members: true,
              },
            },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    return memberships.map((m) => ({
      id: m.organization.id,
      name: m.organization.name,
      slug: m.organization.slug,
      role: m.role,
      joinedAt: m.createdAt,
      stats: {
        projectsCount: m.organization._count.projects,
        membersCount: m.organization._count.members,
      },
    }));
  }

  static async createOrganization(userId: string, input: CreateOrganizationInput) {
    const slug = this.generateSlug(input.name);

    const organization = await prisma.organization.create({
      data: {
        name: input.name,
        slug,
        members: {
          create: {
            userId,
            role: Role.OWNER,
          },
        },
      },
      include: {
        members: true,
      },
    });

    await AuditService.record({
      organizationId: organization.id,
      userId,
      action: 'ORGANIZATION_CREATED',
      resourceType: 'Organization',
      resourceId: organization.id,
      metadata: { name: organization.name, slug: organization.slug },
    });

    return {
      id: organization.id,
      name: organization.name,
      slug: organization.slug,
      role: Role.OWNER,
      createdAt: organization.createdAt,
    };
  }

  static async getOrganizationById(orgId: string, userId: string) {
    const membership = await prisma.organizationMember.findUnique({
      where: {
        userId_organizationId: {
          userId,
          organizationId: orgId,
        },
      },
      include: {
        organization: {
          include: {
            _count: {
              select: {
                projects: true,
                members: true,
              },
            },
          },
        },
      },
    });

    if (!membership) {
      throw new AppError('Organization not found or you do not have access', 404, 'ORGANIZATION_NOT_FOUND');
    }

    return {
      id: membership.organization.id,
      name: membership.organization.name,
      slug: membership.organization.slug,
      role: membership.role,
      createdAt: membership.organization.createdAt,
      updatedAt: membership.organization.updatedAt,
      stats: {
        projectsCount: membership.organization._count.projects,
        membersCount: membership.organization._count.members,
      },
    };
  }

  static async listMembers(orgId: string, userId: string) {
    const membership = await prisma.organizationMember.findUnique({
      where: {
        userId_organizationId: {
          userId,
          organizationId: orgId,
        },
      },
    });

    if (!membership) {
      throw new AppError('Organization not found or you do not have access', 404, 'ORGANIZATION_NOT_FOUND');
    }

    const members = await prisma.organizationMember.findMany({
      where: { organizationId: orgId },
      include: {
        user: {
          select: {
            id: true,
            email: true,
            fullName: true,
          },
        },
      },
      orderBy: [{ role: 'asc' }, { createdAt: 'asc' }],
    });

    return members.map((m) => ({
      id: m.id,
      userId: m.user.id,
      email: m.user.email,
      fullName: m.user.fullName,
      role: m.role,
      joinedAt: m.createdAt,
    }));
  }

  static async addMember(orgId: string, requestingUserId: string, input: AddMemberInput) {
    const requestingMembership = await prisma.organizationMember.findUnique({
      where: {
        userId_organizationId: {
          userId: requestingUserId,
          organizationId: orgId,
        },
      },
    });

    if (!requestingMembership) {
      throw new AppError('Organization access denied', 403, 'FORBIDDEN');
    }

    if (requestingMembership.role !== Role.OWNER && requestingMembership.role !== Role.ADMIN) {
      throw new AppError('Only Owners and Admins can add members', 403, 'INSUFFICIENT_PERMISSIONS');
    }

    if (requestingMembership.role === Role.ADMIN && input.role === Role.OWNER) {
      throw new AppError('Admins cannot assign the OWNER role', 403, 'INSUFFICIENT_PERMISSIONS');
    }

    const targetUser = await prisma.user.findUnique({
      where: { email: input.email },
    });

    if (!targetUser) {
      throw new AppError('User with this email address does not exist', 404, 'USER_NOT_FOUND');
    }

    const existingMembership = await prisma.organizationMember.findUnique({
      where: {
        userId_organizationId: {
          userId: targetUser.id,
          organizationId: orgId,
        },
      },
    });

    if (existingMembership) {
      throw new AppError('This user is already a member of this organization', 409, 'ALREADY_MEMBER');
    }

    const newMembership = await prisma.organizationMember.create({
      data: {
        userId: targetUser.id,
        organizationId: orgId,
        role: input.role,
      },
      include: {
        user: {
          select: {
            id: true,
            email: true,
            fullName: true,
          },
        },
      },
    });

    await AuditService.record({
      organizationId: orgId,
      userId: requestingUserId,
      action: 'MEMBER_ADDED',
      resourceType: 'OrganizationMember',
      resourceId: newMembership.id,
      metadata: {
        targetUserId: targetUser.id,
        targetEmail: targetUser.email,
        assignedRole: input.role,
      },
    });

    return {
      id: newMembership.id,
      userId: newMembership.user.id,
      email: newMembership.user.email,
      fullName: newMembership.user.fullName,
      role: newMembership.role,
      joinedAt: newMembership.createdAt,
    };
  }

  static async updateMemberRole(
    orgId: string,
    requestingUserId: string,
    memberId: string,
    input: UpdateMemberRoleInput
  ) {
    const requestingMembership = await prisma.organizationMember.findUnique({
      where: {
        userId_organizationId: {
          userId: requestingUserId,
          organizationId: orgId,
        },
      },
    });

    if (!requestingMembership) {
      throw new AppError('Organization access denied', 403, 'FORBIDDEN');
    }

    if (requestingMembership.role !== Role.OWNER && requestingMembership.role !== Role.ADMIN) {
      throw new AppError('Only Owners and Admins can update member roles', 403, 'INSUFFICIENT_PERMISSIONS');
    }

    const targetMembership = await prisma.organizationMember.findUnique({
      where: { id: memberId },
    });

    if (!targetMembership || targetMembership.organizationId !== orgId) {
      throw new AppError('Member not found in this organization', 404, 'MEMBER_NOT_FOUND');
    }

    // Protection rule: Admin cannot alter Owner's role or promote anyone to Owner
    if (requestingMembership.role === Role.ADMIN) {
      if (targetMembership.role === Role.OWNER) {
        throw new AppError('Admins cannot modify the role of an Owner', 403, 'INSUFFICIENT_PERMISSIONS');
      }
      if (input.role === Role.OWNER) {
        throw new AppError('Admins cannot promote a member to Owner', 403, 'INSUFFICIENT_PERMISSIONS');
      }
    }

    // Protection rule: Prevent removing the final owner
    if (targetMembership.role === Role.OWNER && input.role !== Role.OWNER) {
      const ownerCount = await prisma.organizationMember.count({
        where: {
          organizationId: orgId,
          role: Role.OWNER,
        },
      });

      if (ownerCount <= 1) {
        throw new AppError(
          'Cannot demote the final Owner. An organization must have at least one active Owner',
          400,
          'FINAL_OWNER_PROTECTION'
        );
      }
    }

    const updated = await prisma.organizationMember.update({
      where: { id: memberId },
      data: { role: input.role },
      include: {
        user: {
          select: {
            id: true,
            email: true,
            fullName: true,
          },
        },
      },
    });

    await AuditService.record({
      organizationId: orgId,
      userId: requestingUserId,
      action: 'MEMBER_ROLE_UPDATED',
      resourceType: 'OrganizationMember',
      resourceId: updated.id,
      metadata: {
        targetUserId: updated.user.id,
        targetEmail: updated.user.email,
        oldRole: targetMembership.role,
        newRole: input.role,
      },
    });

    return {
      id: updated.id,
      userId: updated.user.id,
      email: updated.user.email,
      fullName: updated.user.fullName,
      role: updated.role,
      updatedAt: updated.updatedAt,
    };
  }

  static async removeMember(orgId: string, requestingUserId: string, memberId: string) {
    const requestingMembership = await prisma.organizationMember.findUnique({
      where: {
        userId_organizationId: {
          userId: requestingUserId,
          organizationId: orgId,
        },
      },
    });

    if (!requestingMembership) {
      throw new AppError('Organization access denied', 403, 'FORBIDDEN');
    }

    if (requestingMembership.role !== Role.OWNER && requestingMembership.role !== Role.ADMIN) {
      throw new AppError('Only Owners and Admins can remove members', 403, 'INSUFFICIENT_PERMISSIONS');
    }

    const targetMembership = await prisma.organizationMember.findUnique({
      where: { id: memberId },
    });

    if (!targetMembership || targetMembership.organizationId !== orgId) {
      throw new AppError('Member not found in this organization', 404, 'MEMBER_NOT_FOUND');
    }

    // Protection rule: Admin cannot remove an Owner
    if (requestingMembership.role === Role.ADMIN && targetMembership.role === Role.OWNER) {
      throw new AppError('Admins cannot remove an Owner from the organization', 403, 'INSUFFICIENT_PERMISSIONS');
    }

    // Protection rule: Cannot remove the final owner
    if (targetMembership.role === Role.OWNER) {
      const ownerCount = await prisma.organizationMember.count({
        where: {
          organizationId: orgId,
          role: Role.OWNER,
        },
      });

      if (ownerCount <= 1) {
        throw new AppError(
          'Cannot remove the final Owner. An organization must have at least one active Owner',
          400,
          'FINAL_OWNER_PROTECTION'
        );
      }
    }

    await prisma.organizationMember.delete({
      where: { id: memberId },
    });

    await AuditService.record({
      organizationId: orgId,
      userId: requestingUserId,
      action: 'MEMBER_REMOVED',
      resourceType: 'OrganizationMember',
      resourceId: memberId,
      metadata: {
        removedUserId: targetMembership.userId,
        role: targetMembership.role,
      },
    });

    return { success: true, message: 'Member removed successfully' };
  }
}
