import { Request, Response, NextFunction } from 'express';
import { MetricsService } from './metrics.service.js';
import { sendSuccess } from '../../utils/response.js';

export class MetricsController {
  static async getReliabilityMetrics(_req: Request, res: Response, next: NextFunction) {
    try {
      const metrics = await MetricsService.getReliabilityMetrics();
      return sendSuccess(res, metrics);
    } catch (err) {
      next(err);
    }
  }
}
