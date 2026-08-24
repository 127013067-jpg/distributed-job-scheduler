import { prisma } from '../src/config/database.js';
import { WorkerConfig } from './config.js';
import { JobPoller } from './poller.js';
import { WorkerHeartbeatService } from './heartbeat.js';
import { WorkerService } from '../src/modules/workers/worker.service.js';
import { logger } from '../src/utils/logger.js';

export class GracefulShutdownHandler {
  private isShuttingDown = false;

  constructor(
    private config: WorkerConfig,
    private poller: JobPoller,
    private heartbeatService: WorkerHeartbeatService
  ) {}

  public register(): void {
    const handleSignal = async (signal: string) => {
      if (this.isShuttingDown) return;
      this.isShuttingDown = true;

      logger.info(`Received ${signal}. Initiating graceful worker shutdown...`, {
        workerId: this.config.workerId,
      });

      try {
        await this.shutdown();
        logger.info('Graceful worker shutdown completed cleanly.');
        process.exit(0);
      } catch (err: any) {
        logger.error('Error occurred during worker shutdown sequence', { error: err.message });
        process.exit(1);
      }
    };

    process.on('SIGINT', () => handleSignal('SIGINT'));
    process.on('SIGTERM', () => handleSignal('SIGTERM'));
  }

  public async shutdown(): Promise<void> {
    // 1. Enter DRAINING state: stop claiming any new jobs
    this.poller.setDraining();

    try {
      await WorkerService.markDraining(this.config.workerId);
    } catch (err: any) {
      logger.warn('Failed to update worker status to DRAINING in DB', { error: err.message });
    }

    // 2. Await inflight jobs with configurable timeout
    const { completed, remaining } = await this.poller.waitForActiveExecutions(this.config.shutdownTimeoutMs);

    if (!completed) {
      logger.warn(`Shutdown timeout elapsed with ${remaining} job(s) still in progress.`);
    }

    // 3. Stop heartbeat timer
    this.heartbeatService.stop();

    // 4. Mark worker OFFLINE in database
    try {
      await WorkerService.markOffline(this.config.workerId);
    } catch (err: any) {
      logger.error('Failed to update worker status to OFFLINE in DB', { error: err.message });
    }

    // 5. Disconnect database pool
    try {
      await prisma.$disconnect();
    } catch (err: any) {
      logger.warn('Error disconnecting Prisma client on worker shutdown', { error: err.message });
    }
  }
}
