import { JobContext } from '../registry.js';
import { LogLevel } from '../../src/types/index.js';

export async function dataHandler(ctx: JobContext): Promise<Record<string, unknown>> {
  const { payload } = ctx;
  const batchId = payload?.batchId || `batch-${Date.now()}`;
  const recordCount = Number(payload?.recordCount || 500);
  const destination = payload?.destination || 'analytics_warehouse';

  await ctx.log(`Starting ETL batch transformation: ${batchId}`, LogLevel.INFO, { batchId, recordCount, destination });

  // Simulate record iteration and transformation
  const latencyMs = Math.min(Math.max(Number(payload?.delayMs || 35), 10), 500);
  await new Promise((resolve) => setTimeout(resolve, latencyMs));

  const validRecords = Math.floor(recordCount * 0.98);
  const skippedRecords = recordCount - validRecords;

  if (skippedRecords > 0) {
    await ctx.log(`ETL batch completed with ${skippedRecords} records skipped due to formatting warnings`, LogLevel.WARN, { skippedRecords });
  }

  await ctx.log(`ETL batch successfully ingested into ${destination}`, LogLevel.INFO, { validRecords, destination });

  return {
    transformed: true,
    batchId,
    totalRecords: recordCount,
    validRecords,
    skippedRecords,
    destination,
    completedAt: new Date().toISOString(),
  };
}
