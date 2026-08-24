import { RetryStrategy } from '../../types/index.js';

export interface RetryPolicyConfig {
  strategy: RetryStrategy;
  maxAttempts: number;
  initialDelaySec?: number;
  initialDelayMs?: number;
  maxDelaySec?: number;
  maxDelayMs?: number;
  jitter?: boolean;
  jitterEnabled?: boolean;
  backoffMultiplier?: number;
}

export interface RetryDelayOptions {
  /**
   * Optional deterministic jitter factor in range [0, 1] for testing.
   * If omitted and jitter is enabled, a random factor is used.
   */
  jitterFactor?: number;
}

/**
 * Calculates the retry delay in milliseconds for a specific attempt number.
 * 
 * Strategies:
 * - FIXED: Delay is constant (initialDelay) across all attempts.
 * - LINEAR: Delay scales linearly with attempt number (initialDelay * attemptNumber).
 * - EXPONENTIAL: Delay grows exponentially (initialDelay * multiplier^(attemptNumber - 1)).
 * 
 * Bounds:
 * - Output is strictly capped by maxDelay.
 * - If jitter is enabled, a bounded variation (+/- 20%) is applied.
 */
export function calculateRetryDelay(
  policy: RetryPolicyConfig,
  attemptNumber: number,
  options: RetryDelayOptions = {}
): number {
  // Normalize parameters
  const initialDelayMs = policy.initialDelayMs ?? (policy.initialDelaySec ? policy.initialDelaySec * 1000 : 5000);
  const maxDelayMs = policy.maxDelayMs ?? (policy.maxDelaySec ? policy.maxDelaySec * 1000 : 300000);
  const multiplier = policy.backoffMultiplier ?? 2.0;
  const isJitterEnabled = policy.jitter ?? policy.jitterEnabled ?? true;

  // Bound attempt number to positive integer >= 1
  const attempt = Math.max(1, Math.floor(attemptNumber));

  let baseDelayMs: number;

  switch (policy.strategy) {
    case RetryStrategy.FIXED:
      baseDelayMs = initialDelayMs;
      break;

    case RetryStrategy.LINEAR:
      // attempt 1 -> 1 * initialDelayMs
      // attempt 2 -> 2 * initialDelayMs
      // attempt 3 -> 3 * initialDelayMs
      baseDelayMs = initialDelayMs * attempt;
      break;

    case RetryStrategy.EXPONENTIAL:
    default:
      // attempt 1 -> initialDelayMs * multiplier^0 = initialDelayMs
      // attempt 2 -> initialDelayMs * multiplier^1 = initialDelayMs * 2
      // attempt 3 -> initialDelayMs * multiplier^2 = initialDelayMs * 4
      // attempt 4 -> initialDelayMs * multiplier^3 = initialDelayMs * 8
      baseDelayMs = initialDelayMs * Math.pow(multiplier, attempt - 1);
      break;
  }

  // Cap at maxDelay
  let cappedDelayMs = Math.min(baseDelayMs, maxDelayMs);

  // Apply bounded jitter if enabled
  if (isJitterEnabled && cappedDelayMs > 0) {
    // Jitter range: +/- 20% (i.e. between 0.8 and 1.2 * cappedDelayMs)
    // or customizable jitterFactor for deterministic tests
    const factor = options.jitterFactor !== undefined
      ? (0.8 + options.jitterFactor * 0.4) // deterministic [0.8, 1.2]
      : (0.8 + Math.random() * 0.4);      // random [0.8, 1.2]

    cappedDelayMs = Math.floor(cappedDelayMs * factor);
    // Ensure bounded within [0, maxDelayMs]
    cappedDelayMs = Math.max(0, Math.min(cappedDelayMs, maxDelayMs));
  }

  return Math.round(cappedDelayMs);
}

/**
 * Convenience helper returning delay in seconds (rounded to nearest integer).
 */
export function calculateRetryDelaySec(
  policy: RetryPolicyConfig,
  attemptNumber: number,
  options: RetryDelayOptions = {}
): number {
  return Math.round(calculateRetryDelay(policy, attemptNumber, options) / 1000);
}

/**
 * Computes a schedule array of retry delays for all attempts from 1 to maxAttempts.
 */
export function calculateRetrySchedule(
  policy: RetryPolicyConfig,
  customMaxAttempts?: number
): Array<{ attempt: number; delayMs: number; delaySec: number }> {
  const maxAttempts = customMaxAttempts ?? policy.maxAttempts ?? 3;
  const schedule: Array<{ attempt: number; delayMs: number; delaySec: number }> = [];

  for (let i = 1; i <= maxAttempts; i++) {
    // Preview schedule without jitter for clean display
    const delayMs = calculateRetryDelay({ ...policy, jitter: false }, i);
    schedule.push({
      attempt: i,
      delayMs,
      delaySec: Math.round(delayMs / 1000),
    });
  }

  return schedule;
}
