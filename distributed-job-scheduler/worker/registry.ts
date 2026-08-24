import { LogLevel } from '../src/types/index.js';
import { JobLogService } from '../src/modules/jobs/job-log.service.js';
import { logger } from '../src/utils/logger.js';

export interface JobContext {
  jobId: string;
  executionId: string;
  type: string;
  payload: any;
  attemptNumber: number;
  maxAttempts: number;
  priority: number;
  timeoutSec: number;
  workerId: string;
  log: (message: string, level?: LogLevel, metadata?: Record<string, unknown>) => Promise<void>;
}

export type JobHandler = (ctx: JobContext) => Promise<Record<string, unknown> | void>;

export class WorkerHandlerRegistry {
  private handlers = new Map<string, JobHandler>();

  public register(type: string, handler: JobHandler): void {
    if (this.handlers.has(type)) {
      logger.warn(`Handler for job type '${type}' is being overwritten.`);
    }
    this.handlers.set(type, handler);
  }

  public get(type: string): JobHandler | undefined {
    return this.handlers.get(type);
  }

  public has(type: string): boolean {
    return this.handlers.has(type);
  }

  public getRegisteredTypes(): string[] {
    return Array.from(this.handlers.keys());
  }
}

export const workerHandlerRegistry = new WorkerHandlerRegistry();
