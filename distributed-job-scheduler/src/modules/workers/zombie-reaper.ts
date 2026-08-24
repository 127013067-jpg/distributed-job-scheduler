import { prisma } from '../../config/database.js';
import { JobStatus, WorkerStatus, LogLevel } from '../../types/index.js';
import { calculateRetryDelay, RetryPolicyConfig } from '../retry-policies/retry-calculator.js';
import { classifyError, WorkerCrashError } from '../jobs/failure-classifier.js';
import { logger } from '../../utils/logger.js';

export interface ReapOptions {
  heartbeatTimeoutMs?: number;
  gracePeriodMs?: number;
  batchSize?: number;
}

export interface ReapResult {
  zombieWorkersCount: number;
  recoveredJobsCount: number;
  zombieWorkerIds: string[];
  recoveredJobIds: string[];
}

export class ZombieReaper {
  private static isRunning = false;
  private static timer: NodeJS.Timeout | null = null;

  public static readonly DEFAULT_HEARTBEAT_TIMEOUT_MS = 15000; // 15 seconds
  public static readonly DEFAULT_INTERVAL_MS = 5000; // 5 seconds

  /**
   * Scans for zombie/unresponsive workers and reclaims abandoned jobs.
   * Concurrency-safe: uses PostgreSQL row locking (FOR UPDATE SKIP LOCKED) inside atomic transactions.
   */
  public static async reap(options: ReapOptions = {}): Promise<ReapResult> {
    const timeoutMs = options.heartbeatTimeoutMs ?? this.DEFAULT_HEARTBEAT_TIMEOUT_MS;
    const cutoffTime = new Date(Date.now() - timeoutMs);

    const zombieWorkerIds: string[] = [];
    const recoveredJobIds: string[] = [];

    // 1. Detect and flag zombie workers whose heartbeat timed out
    const deadWorkers = await prisma.$transaction(
      async (tx) => {
        const candidates = await tx.worker.findMany({
          where: {
            status: { in: [WorkerStatus.HEALTHY, WorkerStatus.BUSY, WorkerStatus.STARTING] },
            lastHeartbeat: { lt: cutoffTime },
          },
          select: { id: true, hostname: true, activeJobs: true, lastHeartbeat: true },
        });

        if (candidates.length === 0) return [];

        const candidateIds = candidates.map((c) => c.id);

        await tx.worker.updateMany({
          where: { id: { in: candidateIds } },
          data: { status: WorkerStatus.UNHEALTHY },
        });

        return candidates;
      },
      { timeout: 30000, maxWait: 15000 }
    );

    for (const w of deadWorkers) {
      zombieWorkerIds.push(w.id);
      logger.warn('WORKER_UNHEALTHY', {
        workerId: w.id,
        hostname: w.hostname,
        lastHeartbeat: w.lastHeartbeat,
        thresholdMs: timeoutMs,
      });
    }

    // 2. Transactionally claim and recover abandoned jobs using FOR UPDATE SKIP LOCKED
    const recovered = await prisma.$transaction(
      async (tx) => {
        const jobs = await tx.$queryRaw<
          Array<{ id: string; locked_by_worker: string; status: string; queue_id: string; attempt_count: number; max_attempts: number }>
        >`
          SELECT j.id, j.locked_by_worker, j.status, j.queue_id, j.attempt_count, j.max_attempts
          FROM jobs j
          INNER JOIN workers w ON j.locked_by_worker = w.id
          WHERE j.status IN ('CLAIMED', 'RUNNING')
            AND (w.status = 'UNHEALTHY'::"WorkerStatus" OR w.status = 'OFFLINE'::"WorkerStatus" OR w.last_heartbeat < ${cutoffTime})
          FOR UPDATE OF j SKIP LOCKED
          LIMIT ${options.batchSize ?? 50};
        `;

        const resultJobIds: string[] = [];

        for (const jobRef of jobs) {
          const workerId = jobRef.locked_by_worker;
          const now = new Date();

          // Fetch queue and retry policy
          const queue = await tx.queue.findUnique({
            where: { id: jobRef.queue_id },
            include: { retryPolicy: true, project: true },
          });

          if (!queue) continue;

          const maxAttempts = jobRef.max_attempts || queue.retryPolicy?.maxAttempts || 3;
          const currentAttempt = jobRef.attempt_count;
          const canRetry = currentAttempt < maxAttempts;

          const errorInfo = classifyError(
            new WorkerCrashError(`Worker ${workerId} crashed or failed to report heartbeat for >${timeoutMs}ms`),
            { isCrash: true }
          );

          if (canRetry) {
            const policy: RetryPolicyConfig = {
              strategy: queue.retryPolicy?.strategy || ('EXPONENTIAL' as any),
              maxAttempts,
              initialDelaySec: queue.retryPolicy?.initialDelaySec ?? 5,
              maxDelaySec: queue.retryPolicy?.maxDelaySec ?? 300,
              jitter: queue.retryPolicy?.jitter ?? true,
            };

            const delayMs = calculateRetryDelay(policy, currentAttempt + 1);
            const nextAttemptAt = new Date(now.getTime() + delayMs);
            const nextStatus = delayMs > 100 ? JobStatus.SCHEDULED : JobStatus.QUEUED;

            // Update Job state
            await tx.job.update({
              where: { id: jobRef.id },
              data: {
                status: nextStatus,
                scheduledAt: nextAttemptAt,
                failedAt: now,
                lockedByWorker: null,
                claimedAt: null,
                startedAt: null,
              },
            });

            // Record JobRetry
            await tx.jobRetry.create({
              data: {
                jobId: jobRef.id,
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

            // Mark active execution failed
            await tx.jobExecution.updateMany({
              where: {
                jobId: jobRef.id,
                workerId: workerId,
                status: 'RUNNING',
              },
              data: {
                status: 'FAILED',
                completedAt: now,
                errorMessage: errorInfo.message,
              },
            });

            // Job Log
            await tx.jobLog.create({
              data: {
                jobId: jobRef.id,
                level: LogLevel.WARN,
                message: `Job recovered from unresponsive worker ${workerId}. Re-scheduled for attempt ${currentAttempt + 1} at ${nextAttemptAt.toISOString()}`,
                metadata: {
                  workerId,
                  attemptNumber: currentAttempt,
                  delayMs,
                  nextAttemptAt: nextAttemptAt.toISOString(),
                },
              },
            });
          } else {
            // Move to DLQ
            await tx.job.update({
              where: { id: jobRef.id },
              data: {
                status: JobStatus.DLQ,
                failedAt: now,
                completedAt: now,
                lockedByWorker: null,
              },
            });

            await tx.deadLetterQueueEntry.upsert({
              where: { jobId: jobRef.id },
              create: {
                jobId: jobRef.id,
                queueId: jobRef.queue_id,
                projectId: queue.projectId,
                workerId,
                attemptCount: currentAttempt,
                failureReason: errorInfo.message,
                errorCode: errorInfo.errorCode,
                failedAt: now,
                reason: errorInfo.classification,
                metadata: {
                  workerId,
                  finalAttempt: currentAttempt,
                  maxAttempts,
                },
              },
              update: {
                workerId,
                attemptCount: currentAttempt,
                failureReason: errorInfo.message,
                errorCode: errorInfo.errorCode,
                failedAt: now,
                reason: errorInfo.classification,
                metadata: {
                  workerId,
                  finalAttempt: currentAttempt,
                  maxAttempts,
                },
              },
            });

            await tx.jobRetry.create({
              data: {
                jobId: jobRef.id,
                attemptNumber: currentAttempt,
                failureReason: errorInfo.message,
                errorCode: errorInfo.errorCode,
                errorMessage: errorInfo.message,
                errorClassification: errorInfo.classification,
                workerId,
              },
            });
          }

          // Decrement worker active_jobs
          await tx.$executeRaw`
            UPDATE workers
            SET active_jobs = GREATEST(0, active_jobs - 1)
            WHERE id = ${workerId};
          `;

          resultJobIds.push(jobRef.id);
        }

        return resultJobIds;
      },
      { timeout: 30000, maxWait: 15000 }
    );

    recoveredJobIds.push(...recovered);

    return {
      zombieWorkersCount: zombieWorkerIds.length,
      recoveredJobsCount: recoveredJobIds.length,
      zombieWorkerIds,
      recoveredJobIds,
    };
  }

  /**
   * Starts background recurring reaper daemon.
   */
  public static start(intervalMs = this.DEFAULT_INTERVAL_MS, heartbeatTimeoutMs = this.DEFAULT_HEARTBEAT_TIMEOUT_MS): void {
    if (this.isRunning) return;
    this.isRunning = true;

    logger.info('ZombieReaper daemon started', { intervalMs, heartbeatTimeoutMs });

    this.timer = setInterval(async () => {
      try {
        await this.reap({ heartbeatTimeoutMs });
      } catch (err: any) {
        logger.error('Error during zombie reaper execution', { error: err.message });
      }
    }, intervalMs);
  }

  /**
   * Stops background recurring reaper daemon.
   */
  public static stop(): void {
    if (!this.isRunning) return;
    this.isRunning = false;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    logger.info('ZombieReaper daemon stopped');
  }
}
