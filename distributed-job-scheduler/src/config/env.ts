import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

const envSchema = z.object({
  DATABASE_URL: z.string().url().default('postgresql://postgres:postgres@localhost:5432/distributed_scheduler?schema=public'),
  PORT: z.coerce.number().default(3000),
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  CORS_ORIGIN: z.string().default('*'),
  JWT_SECRET: z.string().min(16).default('scheduler-production-super-secret-jwt-key-2026-distributed-systems'),
  JWT_EXPIRES_IN: z.string().default('7d'),
  WORKER_ID: z.string().default('worker-node-default'),
  WORKER_CONCURRENCY: z.coerce.number().default(5),
  WORKER_POLL_INTERVAL_MS: z.coerce.number().default(1000),
  HEARTBEAT_INTERVAL_MS: z.coerce.number().default(5000),
  HEARTBEAT_TIMEOUT_MS: z.coerce.number().default(30000),
  CRON_EVAL_INTERVAL_MS: z.coerce.number().default(1000),
  ZOMBIE_REAPER_INTERVAL_MS: z.coerce.number().default(15000),
});

export const env = envSchema.parse(process.env);
export default env;
