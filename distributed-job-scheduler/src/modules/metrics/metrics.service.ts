import { prisma } from '../../config/database.js';
import { JobStatus, ExecutionStatus } from '../../types/index.js';

export class MetricsService {
  /**
   * Computes reliability, retry, DLQ, and worker recovery metrics.
   */
  static async getReliabilityMetrics() {
    const [
      totalRetries,
      totalExecutions,
      timeoutCount,
      dlqCount,
      workerFailures,
      abandonedJobs,
      completedJobs,
      avgAttemptsResult,
      retriedCompletedCount,
      retriedDlqCount,
    ] = await Promise.all([
      // Total retry records
      prisma.jobRetry.count(),
      // Total execution attempts
      prisma.jobExecution.count(),
      // Timeouts
      prisma.jobExecution.count({
        where: { status: ExecutionStatus.TIMED_OUT },
      }),
      // DLQ entries
      prisma.deadLetterQueueEntry.count(),
      // Unhealthy or offline workers
      prisma.worker.count({
        where: { status: { in: ['UNHEALTHY', 'OFFLINE'] } },
      }),
      // Abandoned jobs recovered due to worker crashes
      prisma.jobRetry.count({
        where: { errorClassification: 'WORKER_CRASH' },
      }),
      // Total completed jobs
      prisma.job.count({
        where: { status: JobStatus.COMPLETED },
      }),
      // Average attempts per completed job
      prisma.$queryRaw<Array<{ avg_attempts: number | string | null }>>`
        SELECT AVG(attempt_count)::float as avg_attempts
        FROM jobs
        WHERE status = 'COMPLETED';
      `,
      // Retried jobs that eventually reached COMPLETED
      prisma.$queryRaw<Array<{ count: bigint | number }>>`
        SELECT COUNT(DISTINCT j.id) as count
        FROM jobs j
        INNER JOIN job_retries r ON j.id = r.job_id
        WHERE j.status = 'COMPLETED';
      `,
      // Retried jobs that exhausted to DLQ
      prisma.$queryRaw<Array<{ count: bigint | number }>>`
        SELECT COUNT(DISTINCT j.id) as count
        FROM jobs j
        INNER JOIN job_retries r ON j.id = r.job_id
        WHERE j.status = 'DLQ';
      `,
    ]);

    const avgAttempts = avgAttemptsResult[0]?.avg_attempts
      ? Number(Number(avgAttemptsResult[0].avg_attempts).toFixed(2))
      : 1.0;

    const numRetriedCompleted = Number(retriedCompletedCount[0]?.count || 0);
    const numRetriedDlq = Number(retriedDlqCount[0]?.count || 0);
    const totalRetriedDecided = numRetriedCompleted + numRetriedDlq;

    const retrySuccessRate = totalRetriedDecided > 0
      ? Math.round((numRetriedCompleted / totalRetriedDecided) * 100)
      : 100;

    const retryFailureRate = totalRetriedDecided > 0
      ? Math.round((numRetriedDlq / totalRetriedDecided) * 100)
      : 0;

    // Failure classifications breakdown
    const classifications = await prisma.jobRetry.groupBy({
      by: ['errorClassification'],
      _count: { id: true },
    });

    const errorBreakdown: Record<string, number> = {};
    for (const c of classifications) {
      if (c.errorClassification) {
        errorBreakdown[c.errorClassification] = c._count.id;
      }
    }

    return {
      retryCount: totalRetries,
      totalExecutions,
      retrySuccessRate,
      retryFailureRate,
      dlqCount,
      timeoutCount,
      abandonedJobsCount: abandonedJobs,
      recoveredJobsCount: abandonedJobs,
      workerFailuresCount: workerFailures,
      completedJobsCount: completedJobs,
      averageAttemptsPerCompletedJob: avgAttempts,
      errorClassificationBreakdown: errorBreakdown,
      timestamp: new Date(),
    };
  }
}
