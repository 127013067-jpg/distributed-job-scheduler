import { prisma } from '../../config/database.js';
import { JobStatus } from '../../types/index.js';
import { calculateNextRun } from '../scheduled-jobs/scheduled-job.schema.js';

export class SchedulerService {
  private static timer: NodeJS.Timeout | null = null;
  private static isTickInProgress = false;

  /**
   * Promotes due delayed/scheduled jobs from SCHEDULED to QUEUED status.
   * Atomically executes in PostgreSQL to prevent race conditions.
   */
  static async promoteDueScheduledJobs(): Promise<number> {
    const now = new Date();

    // Use Prisma updateMany for atomic status transition
    const result = await prisma.job.updateMany({
      where: {
        status: JobStatus.SCHEDULED,
        scheduledAt: {
          lte: now,
        },
      },
      data: {
        status: JobStatus.QUEUED,
      },
    });

    return result.count;
  }

  /**
   * Evaluates recurring cron schedules, creates new QUEUED jobs,
   * and advances their nextRunAt timestamp using cron-parser.
   */
  static async processRecurringSchedules(): Promise<number> {
    const now = new Date();

    // 1. Find all active schedules that are due
    const dueSchedules = await prisma.scheduledJob.findMany({
      where: {
        isActive: true,
        nextRunAt: {
          lte: now,
        },
      },
      include: {
        queue: {
          select: {
            id: true,
            isPaused: true,
            retryPolicy: {
              select: {
                maxAttempts: true,
              },
            },
          },
        },
      },
    });

    let spawnedCount = 0;

    for (const schedule of dueSchedules) {
      try {
        await prisma.$transaction(async (tx) => {
          // Double check the schedule is still due to prevent multi-instance race conditions
          const current = await tx.scheduledJob.findUnique({
            where: { id: schedule.id },
          });

          if (!current || !current.isActive || current.nextRunAt > now) {
            return;
          }

          // Calculate next occurrence
          const nextRunAt = calculateNextRun(
            schedule.cronSpec,
            schedule.timezone || 'UTC',
            now
          );

          // Resolve maxAttempts
          const maxAttempts =
            schedule.maxAttempts ??
            schedule.queue?.retryPolicy?.maxAttempts ??
            3;

          // Spawn new job in the target queue
          await tx.job.create({
            data: {
              queueId: schedule.queueId,
              type: schedule.type,
              payload: schedule.payload as any,
              status: JobStatus.QUEUED,
              priority: schedule.priority,
              maxAttempts,
              scheduledAt: schedule.nextRunAt,
              metadata: {
                scheduledJobId: schedule.id,
                cronSpec: schedule.cronSpec,
                scheduledRunTime: schedule.nextRunAt,
              },
            },
          });

          // Advance scheduled job pointer
          await tx.scheduledJob.update({
            where: { id: schedule.id },
            data: {
              lastRunAt: now,
              nextRunAt,
            },
          });

          spawnedCount++;
        });
      } catch (err) {
        console.error(`[SchedulerService] Error processing recurring schedule ${schedule.id}:`, err);
      }
    }

    return spawnedCount;
  }

  /**
   * Executes a single scheduler evaluation pass.
   */
  static async tick(): Promise<{ promotedJobsCount: number; spawnedRecurringCount: number }> {
    if (this.isTickInProgress) {
      return { promotedJobsCount: 0, spawnedRecurringCount: 0 };
    }

    this.isTickInProgress = true;
    try {
      const [promotedJobsCount, spawnedRecurringCount] = await Promise.all([
        this.promoteDueScheduledJobs(),
        this.processRecurringSchedules(),
      ]);

      return { promotedJobsCount, spawnedRecurringCount };
    } finally {
      this.isTickInProgress = false;
    }
  }

  /**
   * Start the periodic background scheduler.
   */
  static start(intervalMs: number = 5000): void {
    if (this.timer) return;

    this.timer = setInterval(async () => {
      try {
        await this.tick();
      } catch (err) {
        console.error('[SchedulerService] Uncaught error during tick:', err);
      }
    }, intervalMs);

    // Run first tick immediately
    this.tick().catch((err) =>
      console.error('[SchedulerService] Error in initial tick:', err)
    );
  }

  /**
   * Stop the periodic background scheduler.
   */
  static stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}
