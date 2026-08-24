import { workerConfig, WorkerConfig } from './config.js';
import { registerAllHandlers } from './handlers/index.js';
import { JobPoller } from './poller.js';
import { WorkerHeartbeatService } from './heartbeat.js';
import { GracefulShutdownHandler } from './shutdown.js';
import { WorkerService } from '../src/modules/workers/worker.service.js';
import { WorkerStatus } from '../src/types/index.js';
import { logger } from '../src/utils/logger.js';

export class DistributedWorker {
  private poller: JobPoller;
  private heartbeatService: WorkerHeartbeatService;
  private shutdownHandler: GracefulShutdownHandler;

  constructor(public readonly config: WorkerConfig = workerConfig) {
    this.poller = new JobPoller(this.config);
    this.heartbeatService = new WorkerHeartbeatService(
      this.config,
      () => this.poller.getActiveCount(),
      () => this.poller.getIsDraining()
    );
    this.shutdownHandler = new GracefulShutdownHandler(
      this.config,
      this.poller,
      this.heartbeatService
    );
  }

  public async start(): Promise<void> {
    logger.info('=====================================================');
    logger.info(`STARTING DISTRIBUTED WORKER: ${this.config.workerId}`);
    logger.info(`Hostname: ${this.config.hostname} | Concurrency: ${this.config.concurrency}`);
    logger.info(`Poll Interval: ${this.config.pollIntervalMs}ms | Heartbeat: ${this.config.heartbeatIntervalMs}ms`);
    logger.info('=====================================================');

    // 1. Register all standard job handlers
    registerAllHandlers();

    // 2. Register worker instance in PostgreSQL database
    await WorkerService.register({
      id: this.config.workerId,
      hostname: this.config.hostname,
      ipAddress: this.config.ipAddress,
      concurrency: this.config.concurrency,
      status: WorkerStatus.HEALTHY,
    });

    // 3. Start Heartbeat service
    this.heartbeatService.start();

    // 4. Attach graceful shutdown signal hooks
    this.shutdownHandler.register();

    // 5. Start job poller loop
    this.poller.start();

    logger.info(`Distributed Worker ${this.config.workerId} is active and ready to process jobs.`);
  }

  public async stop(): Promise<void> {
    await this.shutdownHandler.shutdown();
  }

  public getActiveJobCount(): number {
    return this.poller.getActiveCount();
  }
}

// If executed directly from CLI: npm run worker
const isDirectExecution = import.meta.url === `file://${process.argv[1]}`;
if (isDirectExecution) {
  const workerInstance = new DistributedWorker();
  workerInstance.start().catch((err) => {
    logger.error('Fatal error starting distributed worker', { error: err.message });
    process.exit(1);
  });
}
