import os from 'os';
import crypto from 'crypto';
import dotenv from 'dotenv';

dotenv.config();

function getWorkerId(): string {
  if (process.env.WORKER_ID) {
    return process.env.WORKER_ID;
  }
  const hostname = os.hostname().replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 30);
  const randomSuffix = crypto.randomBytes(3).toString('hex');
  return `worker-${hostname}-${process.pid}-${randomSuffix}`;
}

export interface WorkerConfig {
  workerId: string;
  hostname: string;
  ipAddress?: string;
  concurrency: number;
  pollIntervalMs: number;
  heartbeatIntervalMs: number;
  shutdownTimeoutMs: number;
  defaultJobTimeoutSec: number;
}

export const workerConfig: WorkerConfig = {
  workerId: getWorkerId(),
  hostname: os.hostname(),
  ipAddress: process.env.WORKER_IP || undefined,
  concurrency: parseInt(process.env.WORKER_CONCURRENCY || '5', 10),
  pollIntervalMs: parseInt(process.env.WORKER_POLL_INTERVAL_MS || '1000', 10),
  heartbeatIntervalMs: parseInt(process.env.HEARTBEAT_INTERVAL_MS || '3000', 10),
  shutdownTimeoutMs: parseInt(process.env.GRACEFUL_SHUTDOWN_TIMEOUT_MS || '15000', 10),
  defaultJobTimeoutSec: parseInt(process.env.DEFAULT_JOB_TIMEOUT_SEC || '60', 10),
};
