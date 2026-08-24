/**
 * Modular Job Type Registry
 * 
 * Defines standard job types supported by the distributed queue system,
 * their payload schemas, default priorities, timeouts, and metadata.
 * Handlers are registered here in modular fashion; actual execution takes place in worker phase (Phase 5).
 */

export enum JobType {
  EMAIL = 'EMAIL',
  REPORT = 'REPORT',
  IMAGE_PROCESSING = 'IMAGE_PROCESSING',
  DATA_PROCESSING = 'DATA_PROCESSING',
  HTTP_REQUEST = 'HTTP_REQUEST',
  TEST_SUCCESS = 'TEST_SUCCESS',
  TEST_FAILURE = 'TEST_FAILURE',
  SLEEP = 'SLEEP',
}

export interface JobTypeDefinition {
  type: JobType | string;
  name: string;
  description: string;
  defaultPriority: number; // 1 (lowest) to 10 (highest)
  defaultTimeoutSec: number;
  maxAttempts: number;
  validatePayload?: (payload: unknown) => { valid: boolean; error?: string };
}

class JobRegistry {
  private definitions = new Map<string, JobTypeDefinition>();

  constructor() {
    this.registerDefaults();
  }

  private registerDefaults(): void {
    this.register({
      type: JobType.EMAIL,
      name: 'Email Delivery',
      description: 'Sends transactional or notification emails with template rendering and attachment support.',
      defaultPriority: 5,
      defaultTimeoutSec: 60,
      maxAttempts: 3,
      validatePayload: (payload: any) => {
        if (!payload || typeof payload !== 'object') return { valid: false, error: 'Payload must be an object' };
        return { valid: true };
      },
    });

    this.register({
      type: JobType.REPORT,
      name: 'Report Generation',
      description: 'Asynchronous PDF/CSV report compilation, metrics calculation, and cloud storage upload.',
      defaultPriority: 4,
      defaultTimeoutSec: 300,
      maxAttempts: 2,
    });

    this.register({
      type: JobType.IMAGE_PROCESSING,
      name: 'Image Processing',
      description: 'Image transformation, resizing, compression, format conversion, and thumbnail generation.',
      defaultPriority: 5,
      defaultTimeoutSec: 180,
      maxAttempts: 3,
    });

    this.register({
      type: JobType.DATA_PROCESSING,
      name: 'Data Processing & ETL',
      description: 'Batch data transformation, stream ingestion, normalization, and bulk database sync.',
      defaultPriority: 6,
      defaultTimeoutSec: 600,
      maxAttempts: 3,
    });

    this.register({
      type: JobType.HTTP_REQUEST,
      name: 'HTTP Webhook / API Dispatch',
      description: 'Dispatches outbound HTTP requests and webhooks with configurable timeouts and headers.',
      defaultPriority: 5,
      defaultTimeoutSec: 45,
      maxAttempts: 5,
    });

    this.register({
      type: JobType.TEST_SUCCESS,
      name: 'Synthetic Test (Always Succeeds)',
      description: 'Diagnostic job that verifies queue ingestion, worker claiming, and immediate success handling.',
      defaultPriority: 5,
      defaultTimeoutSec: 30,
      maxAttempts: 1,
    });

    this.register({
      type: JobType.TEST_FAILURE,
      name: 'Synthetic Test (Deterministic Failure)',
      description: 'Diagnostic job that throws errors to verify retry backoff policies, execution counters, and DLQ routing.',
      defaultPriority: 5,
      defaultTimeoutSec: 30,
      maxAttempts: 3,
    });

    this.register({
      type: JobType.SLEEP,
      name: 'Sleep / Delay Simulation',
      description: 'Simulates work by sleeping for a specified duration in milliseconds.',
      defaultPriority: 3,
      defaultTimeoutSec: 120,
      maxAttempts: 1,
    });
  }

  public register(def: JobTypeDefinition): void {
    this.definitions.set(def.type, def);
  }

  public get(type: string): JobTypeDefinition | undefined {
    return this.definitions.get(type);
  }

  public isSupported(type: string): boolean {
    return this.definitions.has(type);
  }

  public getAll(): JobTypeDefinition[] {
    return Array.from(this.definitions.values());
  }

  public getSupportedTypes(): string[] {
    return Array.from(this.definitions.keys());
  }
}

export const jobRegistry = new JobRegistry();
