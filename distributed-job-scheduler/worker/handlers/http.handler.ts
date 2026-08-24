import { JobContext } from '../registry.js';
import { LogLevel } from '../../src/types/index.js';

export async function httpHandler(ctx: JobContext): Promise<Record<string, unknown>> {
  const { payload } = ctx;
  const url = payload?.url || 'https://webhook.site/dispatch';
  const method = (payload?.method || 'POST').toUpperCase();
  const headers = payload?.headers || { 'Content-Type': 'application/json' };

  await ctx.log(`Executing HTTP request ${method} to ${url}`, LogLevel.INFO, { method, url, headers });

  // Simulate network request dispatch
  const latencyMs = Math.min(Math.max(Number(payload?.delayMs || 20), 10), 500);
  await new Promise((resolve) => setTimeout(resolve, latencyMs));

  const statusCode = Number(payload?.mockStatusCode || 200);

  if (statusCode >= 400) {
    await ctx.log(`HTTP request failed with status code ${statusCode}`, LogLevel.ERROR, { statusCode, url });
    throw new Error(`HTTP request failed with status code ${statusCode}`);
  }

  await ctx.log(`HTTP request returned successfully with status ${statusCode}`, LogLevel.INFO, { statusCode });

  return {
    dispatched: true,
    url,
    method,
    statusCode,
    responseHeaders: { 'content-type': 'application/json' },
    responseData: { acknowledged: true, serverTime: Date.now() },
  };
}
