import { prisma } from '../../config/database.js';
import { WorkerStatus } from '../../types/index.js';
import { AppError } from '../../utils/response.js';
import { RegisterWorkerInput, WorkerHeartbeatInput, ListWorkersQuery } from './worker.schema.js';
import { logger } from '../../utils/logger.js';

export class WorkerService {
  /**
   * Registers a worker instance. Creates a new record or updates an existing one if restarting.
   */
  static async register(input: RegisterWorkerInput) {
    const worker = await prisma.worker.upsert({
      where: { id: input.id },
      create: {
        id: input.id,
        hostname: input.hostname,
        ipAddress: input.ipAddress || null,
        concurrency: input.concurrency,
        status: input.status,
        startedAt: new Date(),
        lastHeartbeat: new Date(),
        stoppedAt: null,
      },
      update: {
        hostname: input.hostname,
        ipAddress: input.ipAddress || null,
        concurrency: input.concurrency,
        status: input.status,
        lastHeartbeat: new Date(),
        stoppedAt: null,
      },
    });

    logger.info('WORKER_REGISTERED', {
      workerId: worker.id,
      hostname: worker.hostname,
      concurrency: worker.concurrency,
    });

    return worker;
  }

  /**
   * Records a heartbeat for a worker, updating its active status and inserting a heartbeat telemetry row.
   */
  static async heartbeat(workerId: string, input: WorkerHeartbeatInput) {
    const worker = await prisma.worker.findUnique({
      where: { id: workerId },
    });

    if (!worker) {
      throw new AppError(`Worker ${workerId} not found`, 404, 'WORKER_NOT_FOUND');
    }

    const now = new Date();
    const updatedStatus = input.status || (input.activeJobs >= worker.concurrency ? WorkerStatus.BUSY : WorkerStatus.HEALTHY);

    const [updatedWorker, heartbeatRecord] = await prisma.$transaction([
      prisma.worker.update({
        where: { id: workerId },
        data: {
          activeJobs: input.activeJobs,
          lastHeartbeat: now,
          status: updatedStatus,
        },
      }),
      prisma.workerHeartbeat.create({
        data: {
          workerId,
          activeJobs: input.activeJobs,
          cpuUsage: input.cpuUsage ?? null,
          memoryUsage: input.memoryUsage ?? null,
          timestamp: now,
        },
      }),
    ]);

    return { worker: updatedWorker, heartbeat: heartbeatRecord };
  }

  /**
   * List workers with pagination, status filtering, and computed health state.
   */
  static async listWorkers(query: ListWorkersQuery) {
    const page = query.page || 1;
    const limit = query.limit || 20;
    const skip = (page - 1) * limit;

    const where: any = {};

    if (query.status) {
      where.status = query.status;
    }

    if (query.search) {
      where.OR = [
        { id: { contains: query.search, mode: 'insensitive' } },
        { hostname: { contains: query.search, mode: 'insensitive' } },
        { ipAddress: { contains: query.search, mode: 'insensitive' } },
      ];
    }

    const [total, workers] = await Promise.all([
      prisma.worker.count({ where }),
      prisma.worker.findMany({
        where,
        skip,
        take: limit,
        orderBy: [{ lastHeartbeat: 'desc' }, { startedAt: 'desc' }],
        include: {
          _count: {
            select: {
              heartbeats: true,
            },
          },
        },
      }),
    ]);

    const thresholdMs = 15000; // 15 seconds for stale threshold
    const now = Date.now();

    const items = workers.map((w) => {
      const isHeartbeatStale = now - new Date(w.lastHeartbeat).getTime() > thresholdMs;
      const isAlive = w.status !== WorkerStatus.OFFLINE && !isHeartbeatStale;

      return {
        ...w,
        isAlive,
        isHeartbeatStale,
        utilizationPct: w.concurrency > 0 ? Math.round((w.activeJobs / w.concurrency) * 100) : 0,
      };
    });

    return {
      items,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    };
  }

  /**
   * Retrieves single worker details with recent heartbeats.
   */
  static async getWorkerById(id: string) {
    const worker = await prisma.worker.findUnique({
      where: { id },
      include: {
        heartbeats: {
          take: 20,
          orderBy: { timestamp: 'desc' },
        },
      },
    });

    if (!worker) {
      throw new AppError(`Worker ${id} not found`, 404, 'WORKER_NOT_FOUND');
    }

    const thresholdMs = 15000;
    const isHeartbeatStale = Date.now() - new Date(worker.lastHeartbeat).getTime() > thresholdMs;
    const isAlive = worker.status !== WorkerStatus.OFFLINE && !isHeartbeatStale;

    return {
      ...worker,
      isAlive,
      isHeartbeatStale,
      utilizationPct: worker.concurrency > 0 ? Math.round((worker.activeJobs / worker.concurrency) * 100) : 0,
    };
  }

  /**
   * Retrieves worker heartbeats history.
   */
  static async getWorkerHeartbeats(workerId: string, limit = 50) {
    const worker = await prisma.worker.findUnique({
      where: { id: workerId },
    });

    if (!worker) {
      throw new AppError(`Worker ${workerId} not found`, 404, 'WORKER_NOT_FOUND');
    }

    return prisma.workerHeartbeat.findMany({
      where: { workerId },
      take: Math.min(limit, 100),
      orderBy: { timestamp: 'desc' },
    });
  }

  /**
   * Updates worker status to DRAINING.
   */
  static async markDraining(workerId: string) {
    return prisma.worker.update({
      where: { id: workerId },
      data: { status: WorkerStatus.DRAINING },
    });
  }

  /**
   * Updates worker status to OFFLINE upon graceful shutdown.
   */
  static async markOffline(workerId: string) {
    return prisma.worker.update({
      where: { id: workerId },
      data: {
        status: WorkerStatus.OFFLINE,
        stoppedAt: new Date(),
        activeJobs: 0,
      },
    });
  }
}
