export enum FailureClassification {
  TRANSIENT = 'TRANSIENT',
  PERMANENT = 'PERMANENT',
  TIMEOUT = 'TIMEOUT',
  WORKER_CRASH = 'WORKER_CRASH',
  VALIDATION_ERROR = 'VALIDATION_ERROR',
  UNKNOWN = 'UNKNOWN',
}

export class AppJobError extends Error {
  public classification: FailureClassification;
  public errorCode: string;
  public isRetryable: boolean;
  public details?: Record<string, unknown>;

  constructor(
    message: string,
    classification: FailureClassification = FailureClassification.UNKNOWN,
    errorCode = 'JOB_EXECUTION_ERROR',
    isRetryable = true,
    details?: Record<string, unknown>
  ) {
    super(message);
    this.name = 'AppJobError';
    this.classification = classification;
    this.errorCode = errorCode;
    this.isRetryable = isRetryable;
    this.details = details;
  }
}

export class PermanentError extends AppJobError {
  constructor(message: string, errorCode = 'PERMANENT_ERROR', details?: Record<string, unknown>) {
    super(message, FailureClassification.PERMANENT, errorCode, false, details);
    this.name = 'PermanentError';
  }
}

export class ValidationError extends AppJobError {
  constructor(message: string, errorCode = 'VALIDATION_ERROR', details?: Record<string, unknown>) {
    super(message, FailureClassification.VALIDATION_ERROR, errorCode, false, details);
    this.name = 'ValidationError';
  }
}

export class TransientError extends AppJobError {
  constructor(message: string, errorCode = 'TRANSIENT_ERROR', details?: Record<string, unknown>) {
    super(message, FailureClassification.TRANSIENT, errorCode, true, details);
    this.name = 'TransientError';
  }
}

export class TimeoutError extends AppJobError {
  constructor(message: string, errorCode = 'JOB_TIMEOUT', details?: Record<string, unknown>) {
    super(message, FailureClassification.TIMEOUT, errorCode, true, details);
    this.name = 'TimeoutError';
  }
}

export class WorkerCrashError extends AppJobError {
  constructor(message: string, errorCode = 'WORKER_CRASH', details?: Record<string, unknown>) {
    super(message, FailureClassification.WORKER_CRASH, errorCode, true, details);
    this.name = 'WorkerCrashError';
  }
}

export interface ClassifiedErrorInfo {
  classification: FailureClassification;
  errorCode: string;
  isRetryable: boolean;
  message: string;
  stack?: string;
  details?: Record<string, unknown>;
}

/**
 * Inspects any Error/exception thrown during job execution and returns
 * structured classification, retryability flag, and error code.
 */
export function classifyError(
  err: any,
  context?: { isTimeout?: boolean; isCrash?: boolean; forceNonRetryable?: boolean }
): ClassifiedErrorInfo {
  if (context?.isCrash || err instanceof WorkerCrashError) {
    return {
      classification: FailureClassification.WORKER_CRASH,
      errorCode: err?.errorCode || 'WORKER_CRASH',
      isRetryable: true,
      message: err?.message || 'Worker process crashed or lost heartbeat during execution',
      stack: err?.stack,
      details: err?.details,
    };
  }

  if (context?.isTimeout || err instanceof TimeoutError) {
    return {
      classification: FailureClassification.TIMEOUT,
      errorCode: err?.errorCode || 'JOB_TIMEOUT',
      isRetryable: true,
      message: err?.message || 'Job execution timed out',
      stack: err?.stack,
      details: err?.details,
    };
  }

  if (context?.forceNonRetryable || err instanceof PermanentError) {
    return {
      classification: FailureClassification.PERMANENT,
      errorCode: err?.errorCode || 'PERMANENT_ERROR',
      isRetryable: false,
      message: err?.message || 'Permanent failure - not retryable',
      stack: err?.stack,
      details: err?.details,
    };
  }

  if (err instanceof ValidationError) {
    return {
      classification: FailureClassification.VALIDATION_ERROR,
      errorCode: err?.errorCode || 'VALIDATION_ERROR',
      isRetryable: false,
      message: err?.message || 'Validation error - invalid payload schema',
      stack: err?.stack,
      details: err?.details,
    };
  }

  if (err instanceof TransientError) {
    return {
      classification: FailureClassification.TRANSIENT,
      errorCode: err?.errorCode || 'TRANSIENT_ERROR',
      isRetryable: true,
      message: err?.message || 'Transient error occurred',
      stack: err?.stack,
      details: err?.details,
    };
  }

  if (err instanceof AppJobError) {
    return {
      classification: err.classification,
      errorCode: err.errorCode,
      isRetryable: err.isRetryable,
      message: err.message,
      stack: err.stack,
      details: err.details,
    };
  }

  // Check error message or code keywords for automatic heuristics
  const msg = (err?.message || String(err)).toLowerCase();
  const code = (err?.code || '').toLowerCase();

  if (msg.includes('validation') || msg.includes('invalid payload') || msg.includes('bad request') || msg.includes('non-retryable') || msg.includes('permanent')) {
    return {
      classification: FailureClassification.PERMANENT,
      errorCode: 'PERMANENT_ERROR',
      isRetryable: false,
      message: err?.message || 'Permanent error occurred',
      stack: err?.stack,
    };
  }

  if (msg.includes('timeout') || msg.includes('timed out') || code.includes('etimedout')) {
    return {
      classification: FailureClassification.TIMEOUT,
      errorCode: 'TIMEOUT_ERROR',
      isRetryable: true,
      message: err?.message || 'Execution timed out',
      stack: err?.stack,
    };
  }

  if (msg.includes('connection') || msg.includes('econnrefused') || msg.includes('network') || msg.includes('503') || msg.includes('rate limit')) {
    return {
      classification: FailureClassification.TRANSIENT,
      errorCode: 'TRANSIENT_NETWORK_ERROR',
      isRetryable: true,
      message: err?.message || 'Transient network error',
      stack: err?.stack,
    };
  }

  return {
    classification: FailureClassification.UNKNOWN,
    errorCode: 'UNKNOWN_EXECUTION_ERROR',
    isRetryable: true, // Default to retryable unless marked permanent
    message: err?.message || 'An unknown error occurred during job execution',
    stack: err?.stack,
  };
}
