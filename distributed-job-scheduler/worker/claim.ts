import { prisma } from '../src/config/database.js';
import { logger } from '../src/utils/logger.js';

export interface ClaimedJob {
  id: string;
  queueId: string;
  type: string;
  payload: any;
  priority: number;
  attemptCount: number;
  maxAttempts: number;
  timeoutSec: number;
  executionId: string;
  claimedAt: Date;
}

/**
 * Atomically claims the next eligible job from PostgreSQL using row-level locking (FOR UPDATE SKIP LOCKED).
 * Ensures queue-level concurrency limits, queue pause state, worker capacity, and job scheduling conditions
 * are strictly enforced within a single ACID transaction.
 */
export async function claimNextJob(workerId: string): Promise<ClaimedJob | null> {
  try {
    const result = await prisma.$transaction(async (tx) => {
      // 1. Find the highest-priority eligible candidate job using FOR UPDATE SKIP LOCKED
      const candidateJobs: any[] = await tx.$queryRaw`
        SELECT 
          j.id,
          j.queue_id AS "queueId",
          j.type,
          j.payload,
          j.priority,
          j.attempt_count AS "attemptCount",
          j.max_attempts AS "maxAttempts",
          COALESCE(j.timeout_sec, 300) AS "timeoutSec",
          q.concurrency_limit AS "concurrencyLimit",
          q.priority AS "queuePriority",
          q.is_paused AS "isPaused"
        FROM jobs j
        JOIN queues q ON j.queue_id = q.id
        WHERE j.status = 'QUEUED'::"JobStatus"
          AND j.scheduled_at <= NOW()
          AND q.is_paused = false
        ORDER BY q.priority DESC, j.priority DESC, j.scheduled_at ASC, j.created_at ASC
        FOR UPDATE OF j SKIP LOCKED
        LIMIT 1;
      `;

      if (!candidateJobs || candidateJobs.length === 0) {
        return null;
      }

      const candidate = candidateJobs[0];

      // 2. Lock the queue row to serialize concurrency checking for this specific queue
      const queueRows: any[] = await tx.$queryRaw`
        SELECT id, concurrency_limit AS "concurrencyLimit", is_paused AS "isPaused"
        FROM queues
        WHERE id = ${candidate.queueId}::uuid
        FOR UPDATE;
      `;

      if (!queueRows || queueRows.length === 0 || queueRows[0].isPaused) {
        return null;
      }

      const queue = queueRows[0];

      // 3. Check active jobs count in this queue (CLAIMED or RUNNING)
      const activeCountResult: any[] = await tx.$queryRaw`
        SELECT COUNT(*)::int AS count
        FROM jobs
        WHERE queue_id = ${candidate.queueId}::uuid
          AND status IN ('CLAIMED'::"JobStatus", 'RUNNING'::"JobStatus");
      `;

      const currentActiveCount = activeCountResult[0]?.count || 0;
      if (currentActiveCount >= queue.concurrencyLimit) {
        // Queue capacity is full; do not claim now, release lock on candidate job
        return null;
      }

      // 4. Atomically transition the job from QUEUED to CLAIMED
      const updateResult: any[] = await tx.$queryRaw`
        UPDATE jobs
        SET 
          status = 'CLAIMED'::"JobStatus",
          locked_by_worker = ${workerId},
          claimed_at = NOW(),
          attempt_count = attempt_count + 1,
          updated_at = NOW()
        WHERE id = ${candidate.id}::uuid
        RETURNING attempt_count AS "attemptCount", claimed_at AS "claimedAt";
      `;

      if (!updateResult || updateResult.length === 0) {
        return null;
      }

      const updatedAttemptCount = updateResult[0].attemptCount;
      const claimedAt = updateResult[0].claimedAt || new Date();

      // 5. Create a JobExecution tracking record
      const executionResult: any[] = await tx.$queryRaw`
        INSERT INTO job_executions (
          id,
          job_id,
          worker_id,
          attempt_number,
          status,
          started_at
        ) VALUES (
          gen_random_uuid(),
          ${candidate.id}::uuid,
          ${workerId},
          ${updatedAttemptCount},
          'RUNNING'::"ExecutionStatus",
          NOW()
        )
        RETURNING id;
      `;

      const executionId = executionResult[0].id;

      // 6. Update worker active jobs counter in database
      await tx.$queryRaw`
        UPDATE workers
        SET 
          active_jobs = active_jobs + 1,
          status = CASE 
            WHEN active_jobs + 1 >= concurrency THEN 'BUSY'::"WorkerStatus" 
            ELSE 'HEALTHY'::"WorkerStatus" 
          END,
          last_heartbeat = NOW()
        WHERE id = ${workerId};
      `;

      return {
        id: candidate.id,
        queueId: candidate.queueId,
        type: candidate.type,
        payload: typeof candidate.payload === 'string' ? JSON.parse(candidate.payload) : candidate.payload,
        priority: candidate.priority,
        attemptCount: updatedAttemptCount,
        maxAttempts: candidate.maxAttempts,
        timeoutSec: candidate.timeoutSec,
        executionId,
        claimedAt,
      };
    });

    if (result) {
      logger.info('JOB_CLAIMED_SUCCESSFULLY', {
        jobId: result.id,
        workerId,
        type: result.type,
        attempt: result.attemptCount,
        executionId: result.executionId,
      });
    }

    return result;
  } catch (err: any) {
    logger.error('Error claiming next job from database', { workerId, error: err.message });
    return null;
  }
}
