import path from 'path';
import http from 'http';
import { createApp } from './app.js';
import { env } from './config/env.js';
import { prisma, disconnectDatabase } from './config/database.js';
import { logger } from './utils/logger.js';
import { errorHandler, notFoundHandler } from './middleware/error.middleware.js';
import { createServer as createViteServer } from 'vite';
import { SchedulerService } from './modules/scheduler/scheduler.service.js';

async function startServer() {
  const app = createApp();

  // Vite integration: serve frontend assets & fallback
  if (process.env.NODE_ENV !== 'production') {
    try {
      const vite = await createViteServer({
        server: { middlewareMode: true },
        appType: 'spa',
      });
      app.use(vite.middlewares);
    } catch (err: any) {
      logger.warn('Vite dev server middleware could not be loaded', { error: err.message });
    }
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(expressStatic(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  // API 404 handler (for unmatched /api/* requests)
  app.use('/api', notFoundHandler);

  // Global error handler
  app.use(errorHandler);

  const server = http.createServer(app);

  server.listen(env.PORT, '0.0.0.0', async () => {
    logger.info(`Server running on port ${env.PORT} in ${env.NODE_ENV} mode`);
    try {
      await prisma.$connect();
      logger.info('Database connected successfully via Prisma');
      // Start scheduler background promotion loop
      SchedulerService.start(5000);
      logger.info('SchedulerService background worker started');
    } catch (err: any) {
      logger.error('Initial database connection failed', { error: err.message });
    }
  });

  // Graceful shutdown handling
  const shutdown = async (signal: string) => {
    logger.info(`Received ${signal}. Initiating graceful shutdown...`);
    SchedulerService.stop();
    server.close(async () => {
      logger.info('HTTP server closed');
      await disconnectDatabase();
      logger.info('Database disconnected. Process terminating gracefully.');
      process.exit(0);
    });

    // Force exit after 10 seconds timeout if still lingering
    setTimeout(() => {
      logger.error('Graceful shutdown timed out. Forcing process exit.');
      process.exit(1);
    }, 10000).unref();
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));

  return { app, server };
}

// Helper for static files in ESM
import express from 'express';
const expressStatic = express.static;

startServer().catch((err) => {
  logger.error('Fatal error starting server', { error: err.message, stack: err.stack });
  process.exit(1);
});
