import { JobContext } from '../registry.js';
import { LogLevel } from '../../src/types/index.js';

export async function emailHandler(ctx: JobContext): Promise<Record<string, unknown>> {
  const { payload } = ctx;
  const to = payload?.to || 'user@example.com';
  const subject = payload?.subject || 'Notification';
  const template = payload?.template || 'standard';

  await ctx.log(`Preparing email dispatch to recipient: ${to}`, LogLevel.INFO, { to, subject, template });

  // Simulate rendering template and sending SMTP/API request
  const latencyMs = Math.min(Math.max(Number(payload?.delayMs || 20), 10), 500);
  await new Promise((resolve) => setTimeout(resolve, latencyMs));

  const messageId = `<msg-${Date.now()}-${Math.random().toString(36).substring(2, 9)}@mail.worker.local>`;

  await ctx.log(`Email successfully delivered. Message-ID: ${messageId}`, LogLevel.INFO, { messageId, to });

  return {
    delivered: true,
    recipient: to,
    subject,
    messageId,
    timestamp: new Date().toISOString(),
  };
}
