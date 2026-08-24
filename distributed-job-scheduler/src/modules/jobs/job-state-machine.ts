import { JobStatus } from '../../types/index.js';
import { AppError } from '../../utils/response.js';

export class JobStateMachine {
  /**
   * Defines allowed status transitions in the job lifecycle.
   */
  private static readonly VALID_TRANSITIONS: Record<JobStatus, JobStatus[]> = {
    [JobStatus.SCHEDULED]: [
      JobStatus.QUEUED,
      JobStatus.CANCELLED,
    ],
    [JobStatus.QUEUED]: [
      JobStatus.CLAIMED,
      JobStatus.CANCELLED,
    ],
    [JobStatus.CLAIMED]: [
      JobStatus.RUNNING,
      JobStatus.QUEUED, // Released back to queue if worker fails or heartbeat expires
      JobStatus.FAILED,
      JobStatus.CANCELLED,
    ],
    [JobStatus.RUNNING]: [
      JobStatus.COMPLETED,
      JobStatus.FAILED,
      JobStatus.QUEUED, // Scheduled for retry
      JobStatus.DLQ,    // Exhausted attempts
      JobStatus.CANCELLED,
    ],
    [JobStatus.FAILED]: [
      JobStatus.QUEUED, // Manual or auto retry
      JobStatus.DLQ,    // Moved to Dead Letter Queue
    ],
    [JobStatus.DLQ]: [
      JobStatus.QUEUED, // Reprocessed from DLQ
    ],
    [JobStatus.CANCELLED]: [
      JobStatus.QUEUED, // Manual re-queue
    ],
    [JobStatus.COMPLETED]: [
      JobStatus.QUEUED, // Manual re-run if explicitly requested
    ],
  };

  /**
   * Check if a transition is valid.
   */
  public static isValidTransition(from: JobStatus, to: JobStatus): boolean {
    if (from === to) return true;
    const allowed = this.VALID_TRANSITIONS[from];
    return allowed ? allowed.includes(to) : false;
  }

  /**
   * Asserts valid transition, throwing an AppError if disallowed.
   */
  public static validateTransition(from: JobStatus, to: JobStatus, jobId?: string): void {
    if (!this.isValidTransition(from, to)) {
      throw new AppError(
        `Invalid job status transition from ${from} to ${to}${jobId ? ` for job ${jobId}` : ''}`,
        400,
        'INVALID_STATUS_TRANSITION',
        { from, to, jobId }
      );
    }
  }

  /**
   * Check if a job is in a final/terminal state.
   */
  public static isTerminal(status: JobStatus): boolean {
    return status === JobStatus.COMPLETED || status === JobStatus.CANCELLED || status === JobStatus.DLQ;
  }

  /**
   * Check if a job can be cancelled.
   * COMPLETED jobs cannot be cancelled.
   */
  public static canCancel(status: JobStatus): { allowed: boolean; reason?: string } {
    if (status === JobStatus.COMPLETED) {
      return { allowed: false, reason: 'Completed jobs cannot be cancelled' };
    }
    if (status === JobStatus.CANCELLED) {
      return { allowed: false, reason: 'Job is already cancelled' };
    }
    return { allowed: true };
  }

  /**
   * Check if a job can be manually retried.
   */
  public static canManualRetry(status: JobStatus): { allowed: boolean; reason?: string } {
    if (status === JobStatus.RUNNING || status === JobStatus.CLAIMED) {
      return { allowed: false, reason: 'Cannot retry a job that is currently active or claimed by a worker' };
    }
    return { allowed: true };
  }
}
