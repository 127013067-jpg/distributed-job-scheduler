import { Request, Response, NextFunction } from 'express';
import { ZodError } from 'zod';
import { Prisma } from '@prisma/client';
import { AppError, sendError } from '../utils/response.js';
import { logger } from '../utils/logger.js';
import { env } from '../config/env.js';

export function notFoundHandler(req: Request, res: Response) {
  return sendError(
    res,
    `Route not found: ${req.method} ${req.originalUrl}`,
    404,
    'NOT_FOUND'
  );
}

export function errorHandler(
  err: any,
  req: Request,
  res: Response,
  _next: NextFunction
) {
  // 1. Handled AppError
  if (err instanceof AppError) {
    return sendError(res, err.message, err.statusCode, err.code, err.details);
  }

  // 2. Zod Validation Error
  if (err instanceof ZodError) {
    const details = err.issues.map((issue) => ({
      field: issue.path.join('.'),
      message: issue.message,
      code: issue.code,
    }));
    return sendError(res, 'Validation error', 400, 'VALIDATION_ERROR', details);
  }

  // 3. JSON body parsing error
  if (err instanceof SyntaxError && 'status' in err && (err as any).status === 400 && 'body' in err) {
    return sendError(res, 'Invalid JSON body syntax in request', 400, 'MALFORMED_JSON');
  }

  // 4. Prisma known request error
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === 'P2002') {
      const target = (err.meta?.target as string[]) || ['field'];
      return sendError(
        res,
        `A record with this ${target.join(', ')} already exists`,
        409,
        'DUPLICATE_ENTRY',
        { fields: target }
      );
    }
    if (err.code === 'P2025') {
      return sendError(res, 'Requested resource was not found', 404, 'NOT_FOUND');
    }
    if (err.code === 'P2003') {
      return sendError(res, 'Foreign key constraint failed', 400, 'FOREIGN_KEY_VIOLATION');
    }
  }

  // 5. Unhandled Server Error
  logger.error('Unhandled API Exception', {
    error: err.message,
    stack: err.stack,
    method: req.method,
    url: req.originalUrl,
  });

  const message = env.NODE_ENV === 'production' ? 'Internal server error' : err.message;
  return sendError(
    res,
    message,
    500,
    'INTERNAL_SERVER_ERROR',
    env.NODE_ENV === 'development' ? { stack: err.stack } : undefined
  );
}
