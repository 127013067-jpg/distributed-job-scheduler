import { z } from 'zod';
import { WorkerStatus } from '../../types/index.js';

export const registerWorkerSchema = z.object({
  id: z.string().min(1, 'Worker ID is required').max(100),
  hostname: z.string().min(1, 'Hostname is required').max(255),
  ipAddress: z.string().max(100).optional(),
  concurrency: z.coerce.number().int().min(1).max(100).default(5),
  status: z.nativeEnum(WorkerStatus).default(WorkerStatus.HEALTHY),
});

export type RegisterWorkerInput = z.infer<typeof registerWorkerSchema>;

export const workerHeartbeatSchema = z.object({
  activeJobs: z.coerce.number().int().min(0).default(0),
  cpuUsage: z.coerce.number().min(0).max(100).optional(),
  memoryUsage: z.coerce.number().min(0).optional(),
  status: z.nativeEnum(WorkerStatus).optional(),
});

export type WorkerHeartbeatInput = z.infer<typeof workerHeartbeatSchema>;

export const listWorkersQuerySchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().positive().max(100).default(20),
  status: z.nativeEnum(WorkerStatus).optional(),
  search: z.string().optional(),
});

export type ListWorkersQuery = z.infer<typeof listWorkersQuerySchema>;
