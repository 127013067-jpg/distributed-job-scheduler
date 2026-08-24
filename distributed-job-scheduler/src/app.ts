import express, { Express, Request, Response, NextFunction } from 'express';
import cors from 'cors';
import { prisma } from './config/database.js';
import { env } from './config/env.js';
import { sendSuccess, sendError } from './utils/response.js';
import { logger } from './utils/logger.js';
import { errorHandler, notFoundHandler } from './middleware/error.middleware.js';
import { openApiSpec } from './docs/openapi.js';

import authRouter from './modules/auth/auth.routes.js';
import organizationRouter from './modules/organizations/organization.routes.js';
import projectRouter from './modules/projects/project.routes.js';
import retryPolicyRouter from './modules/retry-policies/retry-policy.routes.js';
import queueRouter from './modules/queues/queue.routes.js';
import jobRouter from './modules/jobs/job.routes.js';
import scheduledJobRouter from './modules/scheduled-jobs/scheduled-job.routes.js';
import workerRouter from './modules/workers/worker.routes.js';
import dlqRouter from './modules/dlq/dlq.routes.js';
import metricsRouter from './modules/metrics/metrics.routes.js';

export function createApp(): Express {
  const app = express();

  // Basic security and parsing middlewares
  app.use(cors({ origin: env.CORS_ORIGIN, credentials: true }));
  app.use(express.json({ limit: '10mb' }));
  app.use(express.urlencoded({ extended: true, limit: '10mb' }));

  // Request logger middleware
  app.use((req: Request, res: Response, next: NextFunction) => {
    const start = Date.now();
    res.on('finish', () => {
      const duration = Date.now() - start;
      logger.info('HTTP Request', {
        method: req.method,
        path: req.originalUrl,
        status: res.statusCode,
        durationMs: duration,
        ip: req.ip,
      });
    });
    next();
  });

  // Health check endpoint (verifies actual database connectivity)
  app.get('/api/health', async (_req: Request, res: Response) => {
    try {
      await prisma.$queryRaw`SELECT 1`;
      return sendSuccess(res, {
        status: 'healthy',
        database: 'connected',
      });
    } catch (err: any) {
      logger.error('Health check failed', { error: err.message });
      return res.status(503).json({
        success: false,
        error: {
          code: 'DATABASE_UNAVAILABLE',
          message: 'Database connection check failed',
          details: env.NODE_ENV === 'development' ? err.message : undefined,
        },
      });
    }
  });

  // OpenAPI documentation endpoints
  app.get('/api/docs/spec.json', (_req: Request, res: Response) => {
    return res.json(openApiSpec);
  });

  // API Modules
  app.use('/api/auth', authRouter);
  app.use('/api/organizations', organizationRouter);
  app.use('/api/projects', projectRouter);
  app.use('/api/retry-policies', retryPolicyRouter);
  app.use('/api/queues', queueRouter);
  app.use('/api/jobs', jobRouter);
  app.use('/api/scheduled-jobs', scheduledJobRouter);
  app.use('/api/workers', workerRouter);
  app.use('/api/dlq', dlqRouter);
  app.use('/api/metrics', metricsRouter);

  // 404 handler for unmatched /api routes
  app.use('/api', notFoundHandler);

  // Global error handler
  app.use(errorHandler);

  return app;
}

export default createApp;
