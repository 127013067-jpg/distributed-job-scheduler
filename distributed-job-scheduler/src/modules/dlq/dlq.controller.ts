import { Request, Response, NextFunction } from 'express';
import { DLQService } from './dlq.service.js';
import { sendSuccess, sendPaginated } from '../../utils/response.js';

export class DLQController {
  static async list(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await DLQService.list(req.user!.userId, req.query as any);
      return sendPaginated(res, result.items, result.page, result.limit, result.total);
    } catch (err) {
      next(err);
    }
  }

  static async getById(req: Request, res: Response, next: NextFunction) {
    try {
      const entry = await DLQService.getById(req.params.id, req.user!.userId);
      return sendSuccess(res, entry);
    } catch (err) {
      next(err);
    }
  }

  static async retry(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await DLQService.retry(req.params.id, req.user!.userId, req.body);
      return sendSuccess(res, result);
    } catch (err) {
      next(err);
    }
  }

  static async delete(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await DLQService.delete(req.params.id, req.user!.userId);
      return sendSuccess(res, result);
    } catch (err) {
      next(err);
    }
  }
}
