import { prisma } from '../src/config/database.js';
import { ClaimedJob } from './claim.js';
import { workerHandlerRegistry, JobContext } from './registry.js';
import { JobLogService } from '../src/modules/jobs/job-log.service.js';
import { ExecutionStatus, JobStatus, LogLevel } from '../src/types/index.js';
import { RetryEngine } from '../src/modules/jobs/retry-engine.js';
import { logger } from '../src/utils/logger.js';

export interface ExecutionResult {
  success: boolean;
  jobId: string;
  executionId: string;
  durationMs: number;
  resultPayload?: Record<string, unknown>;
  errorMessage?: string;
}

export class JobExecutor {
  /**
   * Executes a claimed job by invoking its registered handler, monitoring timeouts,
   * logging progress, and updating job & execution records in PostgreSQL.
   */
  public static async executeJob(job: ClaimedJob, workerId: string): Promise<ExecutionResult> {
    const startTime = Date.now();
    const timeoutSec = job.timeoutSec || 60;
    const timeoutMs = timeoutSec * 1000;

    logger.info('JOB_EXECUTION_STARTING', {
      jobId: job.id,
      executionId: job.executionId,
      type: job.type,
      workerId,
      attempt: job.attemptCount,
      timeoutSec,
    });

    // 1. Transition Job status from CLAIMED to RUNNING
    try {
      await prisma.job.update({
        where: { id: job.id },
        data: {
          status: JobStatus.RUNNING,
          startedAt: new Date(),
        },
      });
    } catch (err: any) {
      logger.error('Failed to transition job to RUNNING status', { jobId: job.id, error: err.message });
    }

    // 2. Prepare Context with real DB log persistence
    const ctx: JobContext = {
      jobId: job.id,
      executionId: job.executionId,
      type: job.type,
      payload: job.payload,
      attemptNumber: job.attemptCount,
      maxAttempts: job.maxAttempts,
      priority: job.priority,
      timeoutSec,
      workerId,
      log: async (message: string, level = LogLevel.INFO, metadata?: Record<string, unknown>) => {
        logger.info(`[Job ${job.id}] ${message}`, { level, metadata });
        await JobLogService.log({
          jobId: job.id,
          level,
          message,
          metadata,
        });
      },
    };

    await ctx.log(`Execution started by worker ${workerId} (Attempt ${job.attemptCount}/${job.maxAttempts})`, LogLevel.INFO);

    // 3. Find registered handler
    const handler = workerHandlerRegistry.get(job.type);
    if (!handler) {
      const errorMsg = `No handler registered for job type '${job.type}' on worker ${workerId}`;
      await ctx.log(errorMsg, LogLevel.ERROR);
      return this.handleFailure(job, workerId, startTime, new Error(errorMsg), false);
    }

    // 4. Execute handler with timeout safeguard
    let isTimedOut = false;
    let timeoutTimer: NodeJS.Timeout | null = null;

    try {
      const executionPromise = handler(ctx);
      const timeoutPromise = new Promise<never>((_, reject) => {
        timeoutTimer = setTimeout(() => {
          isTimedOut = true;
          reject(new Error(`Job timed out after ${timeoutSec} seconds`));
        }, timeoutMs);
      });

      const rawResult = await Promise.race([executionPromise, timeoutPromise]);
      if (timeoutTimer) clearTimeout(timeoutTimer);

      const resultPayload = (rawResult && typeof rawResult === 'object') ? rawResult : { executed: true };
      const durationMs = Date.now() - startTime;

      return await this.handleSuccess(job, workerId, durationMs, resultPayload, ctx);
    } catch (err: any) {
      if (timeoutTimer) clearTimeout(timeoutTimer);
      return await this.handleFailure(job, workerId, startTime, err, isTimedOut, ctx);
    }
  }

  private static async handleSuccess(
    job: ClaimedJob,
    workerId: string,
    durationMs: number,
    resultPayload: Record<string, unknown>,
    ctx: JobContext
  ): Promise<ExecutionResult> {
    const now = new Date();
    await ctx.log(`Job execution completed successfully in ${durationMs}ms`, LogLevel.INFO, { durationMs, resultPayload });

    try {
      await prisma.$transaction([
        // Update Execution record
        prisma.jobExecution.update({
          where: { id: job.executionId },
          data: {
            status: ExecutionStatus.COMPLETED,
            completedAt: now,
            durationMs,
            resultPayload: resultPayload as any,
          },
        }),
        // Update Job record
        prisma.job.update({
          where: { id: job.id },
          data: {
            status: JobStatus.COMPLETED,
            completedAt: now,
            lockedByWorker: null,
          },
        }),
        // Decrement worker activeJobs and increment completedJobs
        prisma.$executeRaw`
          UPDATE workers
          SET 
            active_jobs = GREATEST(0, active_jobs - 1),
            completed_jobs = completed_jobs + 1,
            status = CASE 
              WHEN status = 'DRAINING'::"WorkerStatus" THEN 'DRAINING'::"WorkerStatus"
              WHEN GREATEST(0, active_jobs - 1) >= concurrency THEN 'BUSY'::"WorkerStatus" 
              ELSE 'HEALTHY'::"WorkerStatus" 
            END,
            last_heartbeat = NOW()
          WHERE id = ${workerId};
        `,
      ]);
    } catch (err: any) {
      logger.error('Failed to commit job success status to database', { jobId: job.id, error: err.message });
    }

    logger.info('JOB_COMPLETED', {
      jobId: job.id,
      workerId,
      durationMs,
    });

    return {
      success: true,
      jobId: job.id,
      executionId: job.executionId,
      durationMs,
      resultPayload,
    };
  }

  private static async handleFailure(
    job: ClaimedJob,
    workerId: string,
    startTime: number,
    error: Error,
    isTimeout: boolean,
    ctx?: JobContext
  ): Promise<ExecutionResult> {
    const durationMs = Date.now() - startTime;

    if (ctx) {
      await ctx.log(`Job failed: ${error.message}`, LogLevel.ERROR, {
        errorMessage: error.message,
        errorStack: error.stack,
        durationMs,
        isTimeout,
      });
    }

    try {
      // 1. Let RetryEngine handle retry delay calculation, scheduling or DLQ transition,
      // and recording JobRetry / JobExecution status atomically
      await RetryEngine.handleJobFailure(job.id, job.executionId, workerId, error, {
        isTimeout,
        durationMs,
      });

      // 2. Decrement worker activeJobs and increment failedJobs
      await prisma.$executeRaw`
        UPDATE workers
        SET 
          active_jobs = GREATEST(0, active_jobs - 1),
          failed_jobs = failed_jobs + 1,
          status = CASE 
            WHEN status = 'DRAINING'::"WorkerStatus" THEN 'DRAINING'::"WorkerStatus"
            WHEN GREATEST(0, active_jobs - 1) >= concurrency THEN 'BUSY'::"WorkerStatus" 
            ELSE 'HEALTHY'::"WorkerStatus" 
          END,
          last_heartbeat = NOW()
        WHERE id = ${workerId};
      `;
    } catch (err: any) {
      logger.error('Failed to commit job failure status via RetryEngine', { jobId: job.id, error: err.message });
    }

    logger.warn('JOB_FAILED', {
      jobId: job.id,
      workerId,
      durationMs,
      error: error.message,
      isTimeout,
    });

    return {
      success: false,
      jobId: job.id,
      executionId: job.executionId,
      durationMs,
      errorMessage: error.message,
    };
  }
}
