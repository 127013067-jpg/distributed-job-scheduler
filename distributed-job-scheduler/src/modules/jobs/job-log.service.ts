import { prisma } from '../../config/database.js';
import { LogLevel } from '../../types/index.js';
import { logger } from '../../utils/logger.js';

export interface CreateJobLogInput {
  jobId: string;
  level?: LogLevel;
  message: string;
  metadata?: Record<string, unknown>;
}

export class JobLogService {
  /**
   * Records an execution log entry for a job.
   */
  static async log(input: CreateJobLogInput) {
    try {
      return await prisma.jobLog.create({
        data: {
          jobId: input.jobId,
          level: input.level || LogLevel.INFO,
          message: input.message,
          metadata: (input.metadata || {}) as any,
        },
      });
    } catch (err: any) {
      logger.error('Failed to create job log record', { error: err.message, input });
      return null;
    }
  }

  /**
   * Retrieves all logs for a specific job in chronological order.
   */
  static async getLogsByJobId(jobId: string) {
    return prisma.jobLog.findMany({
      where: { jobId },
      orderBy: { timestamp: 'asc' },
    });
  }
}
