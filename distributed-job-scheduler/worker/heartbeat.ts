import os from 'os';
import { prisma } from '../src/config/database.js';
import { WorkerConfig } from './config.js';
import { WorkerStatus } from '../src/types/index.js';
import { logger } from '../src/utils/logger.js';

export class WorkerHeartbeatService {
  private timer: NodeJS.Timeout | null = null;
  private isRunning = false;
  private lastCpuUsage = process.cpuUsage();
  private lastCpuCheck = Date.now();

  constructor(
    private config: WorkerConfig,
    private getActiveJobCount: () => number,
    private isDraining: () => boolean
  ) {}

  public start(): void {
    if (this.isRunning) return;
    this.isRunning = true;

    // Send immediate initial heartbeat
    this.sendHeartbeat().catch((err) => {
      logger.error('Failed to send initial worker heartbeat', { error: err.message });
    });

    this.timer = setInterval(async () => {
      if (!this.isRunning) return;
      try {
        await this.sendHeartbeat();
      } catch (err: any) {
        logger.error('Failed to send periodic worker heartbeat', { error: err.message });
      }
    }, this.config.heartbeatIntervalMs);
  }

  public async sendHeartbeat(): Promise<void> {
    const activeJobs = this.getActiveJobCount();
    const draining = this.isDraining();

    // Calculate approximate CPU usage percentage
    const currentCpu = process.cpuUsage(this.lastCpuUsage);
    const now = Date.now();
    const elapsedMs = Math.max(now - this.lastCpuCheck, 1);
    const cpuPercent = Math.min(
      Math.round(((currentCpu.user + currentCpu.system) / (elapsedMs * 1000 * (os.cpus().length || 1))) * 1000) / 10,
      100
    );

    this.lastCpuUsage = process.cpuUsage();
    this.lastCpuCheck = now;

    // Calculate memory usage in MB
    const mem = process.memoryUsage();
    const memoryMb = Math.round((mem.heapUsed / (1024 * 1024)) * 10) / 10;

    const status = draining
      ? WorkerStatus.DRAINING
      : activeJobs >= this.config.concurrency
      ? WorkerStatus.BUSY
      : WorkerStatus.HEALTHY;

    const timestamp = new Date();

    try {
      await prisma.$transaction([
        prisma.worker.update({
          where: { id: this.config.workerId },
          data: {
            activeJobs,
            lastHeartbeat: timestamp,
            status,
          },
        }),
        prisma.workerHeartbeat.create({
          data: {
            workerId: this.config.workerId,
            activeJobs,
            cpuUsage: cpuPercent,
            memoryUsage: memoryMb,
            timestamp,
          },
        }),
      ]);

      logger.debug('WORKER_HEARTBEAT_EMITTED', {
        workerId: this.config.workerId,
        activeJobs,
        status,
        cpuUsage: `${cpuPercent}%`,
        memoryUsage: `${memoryMb}MB`,
      });
    } catch (err: any) {
      logger.warn('Failed to persist worker heartbeat', { workerId: this.config.workerId, error: err.message });
    }
  }

  public stop(): void {
    this.isRunning = false;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}
