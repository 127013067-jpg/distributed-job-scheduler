import { JobContext } from '../registry.js';
import { LogLevel } from '../../src/types/index.js';
import {
  PermanentError,
  ValidationError,
  TransientError,
  TimeoutError,
} from '../../src/modules/jobs/failure-classifier.js';

export async function testFailureHandler(ctx: JobContext): Promise<Record<string, unknown>> {
  const errorMessage = (ctx.payload?.errorMessage as string) || 'Synthetic intentional error for failure/retry verification';
  const errorType = (ctx.payload?.errorType as string) || 'DEFAULT';

  await ctx.log(`Executing synthetic failure diagnostic job`, LogLevel.WARN, {
    jobId: ctx.jobId,
    attempt: ctx.attemptNumber,
    maxAttempts: ctx.maxAttempts,
    errorType,
  });

  const delayMs = ctx.payload?.delayMs ? Math.min(Number(ctx.payload.delayMs), 2000) : 10;
  if (delayMs > 0) {
    await new Promise((resolve) => setTimeout(resolve, delayMs));
  }

  await ctx.log(`Triggering deterministic failure (${errorType}): ${errorMessage}`, LogLevel.ERROR, {
    errorMessage,
    attemptNumber: ctx.attemptNumber,
    errorType,
  });

  if (errorType === 'PERMANENT') {
    throw new PermanentError(errorMessage);
  } else if (errorType === 'VALIDATION') {
    throw new ValidationError(errorMessage);
  } else if (errorType === 'TRANSIENT') {
    throw new TransientError(errorMessage);
  } else if (errorType === 'TIMEOUT') {
    throw new TimeoutError(errorMessage);
  }

  throw new Error(errorMessage);
}

