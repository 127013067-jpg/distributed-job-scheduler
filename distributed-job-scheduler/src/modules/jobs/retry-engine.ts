import { prisma } from '../../config/database.js';
import { ExecutionStatus, JobStatus, LogLevel, RetryStrategy } from '../../types/index.js';
import { calculateRetryDelay, RetryPolicyConfig } from '../retry-policies/retry-calculator.js';
import { classifyError, ClassifiedErrorInfo } from './failure-classifier.js';
import { JobLogService } from './job-log.service.js';
import { AuditService } from '../audit/audit.service.js';
import { logger } from '../../utils/logger.js';

export interface RetryEngineFailureOptions {
  isTimeout?: boolean;
  isCrash?: boolean;
  forceNonRetryable?: boolean;
  durationMs?: number;
  jitterFactor?: number;
  auditUserId?: string | null;
}

export interface RetryEngineResult {
  jobId: string;
  executionId: string | null;
  status: JobStatus;
  canRetry: boolean;
  attemptNumber: number;
  maxAttempts: number;
  delayMs: number;
  nextAttemptAt: Date | null;
  dlq: boolean;
  errorInfo: ClassifiedErrorInfo;
}

export class RetryEngine {
  /**
   * Processes a job failure atomically inside a PostgreSQL transaction.
   * Calculates retry policy, schedules next attempt (SCHEDULED / QUEUED)
   * or moves the job to DLQ if max attempts are reached or failure is permanent.
   */
  public static async handleJobFailure(
    jobId: string,
    executionId: string | null,
    workerId: string,
    error: any,
    options: RetryEngineFailureOptions = {}
  ): Promise<RetryEngineResult> {
    const errorInfo = classifyError(error, {
      isTimeout: options.isTimeout,
      isCrash: options.isCrash,
      forceNonRetryable: options.forceNonRetryable,
    });

    const now = new Date();

    return await prisma.$transaction(async (tx) => {
      // 1. Fetch job with queue, project, and retry policy
      const job = await tx.job.findUnique({
        where: { id: jobId },
        include: {
          queue: {
            include: {
              project: true,
              retryPolicy: true,
            },
          },
        },
      });

      if (!job) {
        throw new Error(`Job ${jobId} not found during failure handling`);
      }

      // If job is already cancelled or completed, do not retry or alter state
      if (job.status === JobStatus.CANCELLED || job.status === JobStatus.COMPLETED) {
        return {
          jobId: job.id,
          executionId,
          status: job.status,
          canRetry: false,
          attemptNumber: job.attemptCount,
          maxAttempts: job.maxAttempts,
          delayMs: 0,
          nextAttemptAt: null,
          dlq: false,
          errorInfo,
        };
      }

      // 2. Resolve retry policy configuration
      const policy: RetryPolicyConfig = {
        strategy: job.queue.retryPolicy?.strategy || RetryStrategy.EXPONENTIAL,
        maxAttempts: job.maxAttempts || job.queue.retryPolicy?.maxAttempts || 3,
        initialDelaySec: job.queue.retryPolicy?.initialDelaySec ?? 5,
        maxDelaySec: job.queue.retryPolicy?.maxDelaySec ?? 300,
        jitter: job.queue.retryPolicy?.jitter ?? true,
      };

      const maxAttempts = policy.maxAttempts;
      const currentAttempt = job.attemptCount;
      const nextAttemptNumber = currentAttempt + 1;

      // 3. Determine if retry is allowed
      const canRetry = errorInfo.isRetryable && currentAttempt < maxAttempts;

      if (canRetry) {
        // Calculate retry delay using Phase 3 engine
        const delayMs = calculateRetryDelay(policy, nextAttemptNumber, {
          jitterFactor: options.jitterFactor,
        });
        const nextAttemptAt = new Date(now.getTime() + delayMs);
        const nextStatus = delayMs > 100 ? JobStatus.SCHEDULED : JobStatus.QUEUED;

        // Update Job state
        const updatedJob = await tx.job.update({
          where: { id: job.id },
          data: {
            status: nextStatus,
            scheduledAt: nextAttemptAt,
            failedAt: now,
            lockedByWorker: null,
            claimedAt: null,
            startedAt: null,
          },
        });

        // Record JobRetry history
        await tx.jobRetry.create({
          data: {
            jobId: job.id,
            executionId: executionId || null,
            attemptNumber: currentAttempt,
            failureReason: errorInfo.message,
            errorCode: errorInfo.errorCode,
            errorMessage: errorInfo.message,
            errorClassification: errorInfo.classification,
            retryDelayMs: delayMs,
            nextAttemptAt,
            workerId,
          },
        });

        // Update execution record if present
        if (executionId) {
          await tx.jobExecution.update({
            where: { id: executionId },
            data: {
              status: options.isTimeout ? ExecutionStatus.TIMED_OUT : ExecutionStatus.FAILED,
              completedAt: now,
              durationMs: options.durationMs ?? null,
              errorMessage: errorInfo.message,
              errorStack: errorInfo.stack || null,
            },
          });
        }

        // Insert job log
        await tx.jobLog.create({
          data: {
            jobId: job.id,
            level: LogLevel.WARN,
            message: `Execution failed (attempt ${currentAttempt}/${maxAttempts}): ${errorInfo.message}. Next retry scheduled at ${nextAttemptAt.toISOString()} (delay ${delayMs}ms)`,
            metadata: {
              attemptNumber: currentAttempt,
              maxAttempts,
              errorCode: errorInfo.errorCode,
              classification: errorInfo.classification,
              delayMs,
              nextAttemptAt: nextAttemptAt.toISOString(),
              workerId,
            },
          },
        });

        // Record Audit log
        await tx.auditLog.create({
          data: {
            organizationId: job.queue.project.organizationId,
            userId: options.auditUserId || null,
            action: 'JOB_RETRY_SCHEDULED',
            resourceType: 'Job',
            resourceId: job.id,
            metadata: {
              attemptNumber: currentAttempt,
              maxAttempts,
              delayMs,
              nextAttemptAt: nextAttemptAt.toISOString(),
              classification: errorInfo.classification,
              errorCode: errorInfo.errorCode,
            },
          },
        });

        logger.info('JOB_RETRY_SCHEDULED', {
          jobId: job.id,
          workerId,
          attemptNumber: currentAttempt,
          maxAttempts,
          delayMs,
          nextAttemptAt: nextAttemptAt.toISOString(),
          classification: errorInfo.classification,
        });

        return {
          jobId: job.id,
          executionId,
          status: updatedJob.status,
          canRetry: true,
          attemptNumber: currentAttempt,
          maxAttempts,
          delayMs,
          nextAttemptAt,
          dlq: false,
          errorInfo,
        };
      } else {
        // Retries exhausted or non-retryable error -> Move to Dead Letter Queue (DLQ)
        const updatedJob = await tx.job.update({
          where: { id: job.id },
          data: {
            status: JobStatus.DLQ,
            failedAt: now,
            completedAt: now,
            lockedByWorker: null,
          },
        });

        // Create or update DLQ Entry
        await tx.deadLetterQueueEntry.upsert({
          where: { jobId: job.id },
          create: {
            jobId: job.id,
            queueId: job.queueId,
            projectId: job.queue.projectId,
            workerId,
            attemptCount: currentAttempt,
            failureReason: errorInfo.message,
            errorCode: errorInfo.errorCode,
            errorStack: errorInfo.stack || null,
            failedAt: now,
            reason: errorInfo.classification,
            metadata: {
              errorMessage: errorInfo.message,
              classification: errorInfo.classification,
              errorCode: errorInfo.errorCode,
              finalAttempt: currentAttempt,
              maxAttempts,
            },
          },
          update: {
            workerId,
            attemptCount: currentAttempt,
            failureReason: errorInfo.message,
            errorCode: errorInfo.errorCode,
            errorStack: errorInfo.stack || null,
            failedAt: now,
            reason: errorInfo.classification,
            metadata: {
              errorMessage: errorInfo.message,
              classification: errorInfo.classification,
              errorCode: errorInfo.errorCode,
              finalAttempt: currentAttempt,
              maxAttempts,
            },
            resolvedAt: null,
            retriedAt: null,
          },
        });

        // Record final JobRetry record
        await tx.jobRetry.create({
          data: {
            jobId: job.id,
            executionId: executionId || null,
            attemptNumber: currentAttempt,
            failureReason: errorInfo.message,
            errorCode: errorInfo.errorCode,
            errorMessage: errorInfo.message,
            errorClassification: errorInfo.classification,
            retryDelayMs: null,
            nextAttemptAt: null,
            workerId,
          },
        });

        // Update execution record if present
        if (executionId) {
          await tx.jobExecution.update({
            where: { id: executionId },
            data: {
              status: options.isTimeout ? ExecutionStatus.TIMED_OUT : ExecutionStatus.FAILED,
              completedAt: now,
              durationMs: options.durationMs ?? null,
              errorMessage: errorInfo.message,
              errorStack: errorInfo.stack || null,
            },
          });
        }

        // Insert job log for DLQ
        await tx.jobLog.create({
          data: {
            jobId: job.id,
            level: LogLevel.ERROR,
            message: `Job exhausted all ${maxAttempts} retry attempts or failed with permanent error (${errorInfo.classification}). Moved to Dead Letter Queue (DLQ).`,
            metadata: {
              attemptNumber: currentAttempt,
              maxAttempts,
              errorCode: errorInfo.errorCode,
              classification: errorInfo.classification,
              workerId,
            },
          },
        });

        // Record Audit log for DLQ
        await tx.auditLog.create({
          data: {
            organizationId: job.queue.project.organizationId,
            userId: options.auditUserId || null,
            action: 'JOB_DLQ',
            resourceType: 'Job',
            resourceId: job.id,
            metadata: {
              attemptNumber: currentAttempt,
              maxAttempts,
              classification: errorInfo.classification,
              errorCode: errorInfo.errorCode,
              reason: errorInfo.message,
            },
          },
        });

        logger.warn('JOB_DLQ', {
          jobId: job.id,
          workerId,
          attemptNumber: currentAttempt,
          maxAttempts,
          classification: errorInfo.classification,
          reason: errorInfo.message,
        });

        return {
          jobId: job.id,
          executionId,
          status: updatedJob.status,
          canRetry: false,
          attemptNumber: currentAttempt,
          maxAttempts,
          delayMs: 0,
          nextAttemptAt: null,
          dlq: true,
          errorInfo,
        };
      }
    });
  }
}
