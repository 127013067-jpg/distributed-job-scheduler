import { Request, Response, NextFunction } from 'express';
import { ScheduledJobService } from './scheduled-job.service.js';
import { sendSuccess, sendPaginated } from '../../utils/response.js';

export class ScheduledJobController {
  static async list(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await ScheduledJobService.listScheduledJobs(req.user!.userId, req.query as any);
      return sendPaginated(res, result.items, result.page, result.limit, result.total);
    } catch (err) {
      next(err);
    }
  }

  static async getById(req: Request, res: Response, next: NextFunction) {
    try {
      const scheduledJob = await ScheduledJobService.getScheduledJobById(req.params.id, req.user!.userId);
      return sendSuccess(res, scheduledJob);
    } catch (err) {
      next(err);
    }
  }

  static async create(req: Request, res: Response, next: NextFunction) {
    try {
      const scheduledJob = await ScheduledJobService.createScheduledJob(req.user!.userId, req.body);
      return sendSuccess(res, scheduledJob, 201);
    } catch (err) {
      next(err);
    }
  }

  static async update(req: Request, res: Response, next: NextFunction) {
    try {
      const updated = await ScheduledJobService.updateScheduledJob(req.params.id, req.user!.userId, req.body);
      return sendSuccess(res, updated);
    } catch (err) {
      next(err);
    }
  }

  static async delete(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await ScheduledJobService.deleteScheduledJob(req.params.id, req.user!.userId);
      return sendSuccess(res, result);
    } catch (err) {
      next(err);
    }
  }

  static async pause(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await ScheduledJobService.pauseScheduledJob(req.params.id, req.user!.userId);
      return sendSuccess(res, result);
    } catch (err) {
      next(err);
    }
  }

  static async resume(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await ScheduledJobService.resumeScheduledJob(req.params.id, req.user!.userId);
      return sendSuccess(res, result);
    } catch (err) {
      next(err);
    }
  }
}
