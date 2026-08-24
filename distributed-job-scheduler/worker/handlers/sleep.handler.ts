import { JobContext } from '../registry.js';
import { LogLevel } from '../../src/types/index.js';

export async function sleepHandler(ctx: JobContext): Promise<Record<string, unknown>> {
  const durationMs = Math.min(
    Math.max(Number(ctx.payload?.durationMs || ctx.payload?.sleepMs || 100), 10),
    30000
  );

  await ctx.log(`Simulating workload delay for ${durationMs}ms`, LogLevel.INFO, { durationMs });

  const start = Date.now();
  await new Promise((resolve) => setTimeout(resolve, durationMs));
  const actualDurationMs = Date.now() - start;

  await ctx.log(`Sleep delay elapsed (${actualDurationMs}ms)`, LogLevel.INFO, { actualDurationMs });

  return {
    sleptMs: actualDurationMs,
    requestedMs: durationMs,
    completedAt: new Date().toISOString(),
  };
}
