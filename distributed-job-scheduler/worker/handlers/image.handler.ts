import { JobContext } from '../registry.js';
import { LogLevel } from '../../src/types/index.js';

export async function imageHandler(ctx: JobContext): Promise<Record<string, unknown>> {
  const { payload } = ctx;
  const imageUrl = payload?.imageUrl || 'https://images.example.com/asset-101.png';
  const operation = payload?.operation || 'RESIZE_AND_COMPRESS';
  const dimensions = payload?.targetDimensions || { width: 800, height: 600 };

  await ctx.log(`Beginning image transform for ${imageUrl}. Operation: ${operation}`, LogLevel.INFO, { imageUrl, operation, dimensions });

  // Simulate image processing
  const latencyMs = Math.min(Math.max(Number(payload?.delayMs || 25), 10), 500);
  await new Promise((resolve) => setTimeout(resolve, latencyMs));

  const outputUrl = `https://cdn.example.com/optimized/${Date.now()}_thumb.webp`;

  await ctx.log(`Image transform completed successfully. Output: ${outputUrl}`, LogLevel.INFO, { outputUrl });

  return {
    processed: true,
    inputUrl: imageUrl,
    outputUrl,
    operation,
    targetDimensions: dimensions,
    compressionRatio: '68%',
    processedAt: new Date().toISOString(),
  };
}
