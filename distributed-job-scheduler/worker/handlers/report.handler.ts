import { JobContext } from '../registry.js';
import { LogLevel } from '../../src/types/index.js';

export async function reportHandler(ctx: JobContext): Promise<Record<string, unknown>> {
  const { payload } = ctx;
  const reportType = payload?.reportType || 'ANALYTICS_SUMMARY';
  const format = (payload?.format || 'PDF').toUpperCase();
  const dateRange = payload?.dateRange || { start: '2026-01-01', end: '2026-01-31' };

  await ctx.log(`Initiating generation of report: ${reportType} (${format})`, LogLevel.INFO, { reportType, format, dateRange });

  // Simulate report computation
  const latencyMs = Math.min(Math.max(Number(payload?.delayMs || 30), 10), 1000);
  await new Promise((resolve) => setTimeout(resolve, latencyMs));

  const totalRows = Number(payload?.rowCount || 1250);
  const fileUrl = `https://storage.example.com/reports/${reportType.toLowerCase()}_${Date.now()}.${format.toLowerCase()}`;

  await ctx.log(`Report compilation completed. File URL generated: ${fileUrl}`, LogLevel.INFO, { totalRows, fileUrl });

  return {
    generated: true,
    reportType,
    format,
    totalRows,
    fileUrl,
    generatedAt: new Date().toISOString(),
  };
}
