import { JobContext } from '../registry.js';
import { LogLevel } from '../../src/types/index.js';

export async function testSuccessHandler(ctx: JobContext): Promise<Record<string, unknown>> {
  await ctx.log(`Executing synthetic test job (diagnostic)`, LogLevel.INFO, {
    jobId: ctx.jobId,
    attempt: ctx.attemptNumber,
  });

  const delayMs = ctx.payload?.delayMs ? Math.min(Number(ctx.payload.delayMs), 2000) : 10;
  if (delayMs > 0) {
    await new Promise((resolve) => setTimeout(resolve, delayMs));
  }

  await ctx.log(`Synthetic test job completed successfully`, LogLevel.INFO, {
    status: 'PASS',
    executedBy: ctx.workerId,
  });

  return {
    success: true,
    message: 'Synthetic test executed successfully',
    workerId: ctx.workerId,
    echoPayload: ctx.payload || {},
  };
}
