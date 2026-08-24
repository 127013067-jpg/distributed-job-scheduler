import { WorkerConfig } from './config.js';
import { claimNextJob } from './claim.js';
import { JobExecutor } from './executor.js';
import { logger } from '../src/utils/logger.js';

export class JobPoller {
  private isRunning = false;
  private isDraining = false;
  private pollTimeout: NodeJS.Timeout | null = null;
  private activeExecutions = new Set<Promise<void>>();

  constructor(private config: WorkerConfig) {}

  public start(): void {
    if (this.isRunning) return;
    this.isRunning = true;
    this.isDraining = false;

    logger.info('WORKER_POLLER_STARTED', {
      workerId: this.config.workerId,
      concurrency: this.config.concurrency,
      pollIntervalMs: this.config.pollIntervalMs,
    });

    this.scheduleNextPoll(0);
  }

  public getActiveCount(): number {
    return this.activeExecutions.size;
  }

  public getIsDraining(): boolean {
    return this.isDraining;
  }

  public setDraining(): void {
    this.isDraining = true;
    this.stopPolling();
  }

  public stopPolling(): void {
    this.isRunning = false;
    if (this.pollTimeout) {
      clearTimeout(this.pollTimeout);
      this.pollTimeout = null;
    }
  }

  private scheduleNextPoll(delayMs: number): void {
    if (!this.isRunning || this.isDraining) return;

    if (this.pollTimeout) {
      clearTimeout(this.pollTimeout);
    }

    this.pollTimeout = setTimeout(async () => {
      await this.pollOnce();
    }, delayMs);
  }

  private triggerImmediatePoll(): void {
    if (this.isRunning && !this.isDraining && this.activeExecutions.size < this.config.concurrency) {
      this.scheduleNextPoll(0);
    }
  }

  public async pollOnce(): Promise<void> {
    if (!this.isRunning || this.isDraining) return;

    // Check worker local concurrency capacity
    if (this.activeExecutions.size >= this.config.concurrency) {
      this.scheduleNextPoll(this.config.pollIntervalMs);
      return;
    }

    try {
      const job = await claimNextJob(this.config.workerId);

      if (job) {
        const runJob = async () => {
          try {
            await JobExecutor.executeJob(job, this.config.workerId);
          } catch (err: any) {
            logger.error('Unhandled exception during job execution', {
              jobId: job.id,
              workerId: this.config.workerId,
              error: err.message,
            });
          }
        };

        const executionPromise = runJob().finally(() => {
          this.activeExecutions.delete(executionPromise);
          this.triggerImmediatePoll();
        });

        this.activeExecutions.add(executionPromise);

        // If worker still has available capacity, claim next immediately without waiting
        if (this.activeExecutions.size < this.config.concurrency) {
          this.scheduleNextPoll(0);
          return;
        }
      }
    } catch (err: any) {
      logger.error('Error in worker poll cycle', { workerId: this.config.workerId, error: err.message });
    }

    this.scheduleNextPoll(this.config.pollIntervalMs);
  }

  /**
   * Waits for all currently running job executions to complete during shutdown.
   */
  public async waitForActiveExecutions(timeoutMs: number): Promise<{ completed: boolean; remaining: number }> {
    if (this.activeExecutions.size === 0) {
      return { completed: true, remaining: 0 };
    }

    logger.info(`Waiting for ${this.activeExecutions.size} active job execution(s) to finish (timeout: ${timeoutMs}ms)...`);

    const timeoutPromise = new Promise<{ timeout: true }>((resolve) =>
      setTimeout(() => resolve({ timeout: true }), timeoutMs)
    );

    const allFinishedPromise = Promise.all(Array.from(this.activeExecutions)).then(() => ({ timeout: false }));

    const result = await Promise.race([allFinishedPromise, timeoutPromise]);

    return {
      completed: !result.timeout,
      remaining: this.activeExecutions.size,
    };
  }
}
