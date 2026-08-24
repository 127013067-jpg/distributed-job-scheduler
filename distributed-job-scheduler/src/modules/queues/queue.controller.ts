import { Request, Response, NextFunction } from 'express';
import { QueueService } from './queue.service.js';
import { sendSuccess, sendPaginated } from '../../utils/response.js';

export class QueueController {
  static async list(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await QueueService.listQueues(req.user!.userId, req.query as any);
      return sendPaginated(res, result.items, result.page, result.limit, result.total);
    } catch (err) {
      next(err);
    }
  }

  static async getById(req: Request, res: Response, next: NextFunction) {
    try {
      const queue = await QueueService.getQueueById(req.params.id, req.user!.userId);
      return sendSuccess(res, queue);
    } catch (err) {
      next(err);
    }
  }

  static async create(req: Request, res: Response, next: NextFunction) {
    try {
      const queue = await QueueService.createQueue(req.user!.userId, req.body);
      return sendSuccess(res, queue, 201);
    } catch (err) {
      next(err);
    }
  }

  static async update(req: Request, res: Response, next: NextFunction) {
    try {
      const updated = await QueueService.updateQueue(req.params.id, req.user!.userId, req.body);
      return sendSuccess(res, updated);
    } catch (err) {
      next(err);
    }
  }

  static async delete(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await QueueService.deleteQueue(req.params.id, req.user!.userId);
      return sendSuccess(res, result);
    } catch (err) {
      next(err);
    }
  }

  static async pause(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await QueueService.pauseQueue(req.params.id, req.user!.userId);
      return sendSuccess(res, result);
    } catch (err) {
      next(err);
    }
  }

  static async resume(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await QueueService.resumeQueue(req.params.id, req.user!.userId);
      return sendSuccess(res, result);
    } catch (err) {
      next(err);
    }
  }

  static async getStats(req: Request, res: Response, next: NextFunction) {
    try {
      const stats = await QueueService.getQueueStats(req.params.id, req.user!.userId);
      return sendSuccess(res, stats);
    } catch (err) {
      next(err);
    }
  }
}
