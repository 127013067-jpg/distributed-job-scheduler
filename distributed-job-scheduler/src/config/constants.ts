export const JOB_TYPES = {
  EMAIL: 'EMAIL',
  REPORT: 'REPORT',
  IMAGE_PROCESSING: 'IMAGE_PROCESSING',
  DATA_PROCESSING: 'DATA_PROCESSING',
  HTTP_REQUEST: 'HTTP_REQUEST',
  TEST_SUCCESS: 'TEST_SUCCESS',
  TEST_FAILURE: 'TEST_FAILURE',
} as const;

export type JobTypeKey = keyof typeof JOB_TYPES;

export const SOCKET_EVENTS = {
  JOB_CREATED: 'job:created',
  JOB_CLAIMED: 'job:claimed',
  JOB_STARTED: 'job:started',
  JOB_COMPLETED: 'job:completed',
  JOB_FAILED: 'job:failed',
  JOB_RETRIED: 'job:retried',
  JOB_DLQ: 'job:dlq',
  WORKER_REGISTERED: 'worker:registered',
  WORKER_HEARTBEAT: 'worker:heartbeat',
  WORKER_OFFLINE: 'worker:offline',
  QUEUE_STATS_UPDATED: 'queue:stats_updated',
} as const;

export const DEFAULT_PAGINATION = {
  PAGE: 1,
  LIMIT: 20,
  MAX_LIMIT: 100,
} as const;
