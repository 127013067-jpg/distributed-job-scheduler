import { prisma } from '../../config/database.js';
import { logger } from '../../utils/logger.js';

export interface RecordAuditParams {
  organizationId: string;
  userId?: string | null;
  action: string;
  resourceType: string;
  resourceId: string;
  metadata?: Record<string, unknown>;
}

export class AuditService {
  static async record(params: RecordAuditParams) {
    try {
      return await prisma.auditLog.create({
        data: {
          organizationId: params.organizationId,
          userId: params.userId || null,
          action: params.action,
          resourceType: params.resourceType,
          resourceId: params.resourceId,
          metadata: (params.metadata || {}) as any,
        },
      });
    } catch (err: any) {
      logger.error('Failed to write audit log record', { error: err.message, params });
      // Non-blocking: We don't fail user requests if audit logging fails
      return null;
    }
  }

  static async listByOrganization(organizationId: string, page = 1, limit = 20) {
    const skip = (page - 1) * limit;
    const [total, items] = await Promise.all([
      prisma.auditLog.count({ where: { organizationId } }),
      prisma.auditLog.findMany({
        where: { organizationId },
        skip,
        take: limit,
        orderBy: { timestamp: 'desc' },
        include: {
          user: {
            select: {
              id: true,
              email: true,
              fullName: true,
            },
          },
        },
      }),
    ]);

    return { total, items };
  }
}
