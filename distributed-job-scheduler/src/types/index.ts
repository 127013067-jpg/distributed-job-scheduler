import {
  Role,
  JobStatus,
  RetryStrategy,
  WorkerStatus,
  LogLevel,
  ExecutionStatus,
} from '@prisma/client';

export {
  Role,
  JobStatus,
  RetryStrategy,
  WorkerStatus,
  LogLevel,
  ExecutionStatus,
};

export interface AuthUserPayload {
  userId: string;
  email: string;
  fullName: string;
  memberships: {
    organizationId: string;
    role: Role;
  }[];
}

export interface ApiResponse<T = unknown> {
  success: boolean;
  data?: T;
  error?: {
    code: string;
    message: string;
    details?: unknown;
  };
  meta?: {
    page?: number;
    limit?: number;
    total?: number;
    totalPages?: number;
  };
}

export interface JobPayload {
  [key: string]: unknown;
}

export interface JobExecutionResult {
  success: boolean;
  resultPayload?: Record<string, unknown>;
  errorMessage?: string;
  errorStack?: string;
}
