import { Request, Response, NextFunction } from 'express';
import { JobService } from './job.service.js';
import { jobRegistry } from './job-registry.js';
import { sendSuccess, sendPaginated } from '../../utils/response.js';

export class JobController {
  static async list(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await JobService.listJobs(req.user!.userId, req.query as any);
      return sendPaginated(res, result.items, result.page, result.limit, result.total);
    } catch (err) {
      next(err);
    }
  }

  static async getById(req: Request, res: Response, next: NextFunction) {
    try {
      const job = await JobService.getJobById(req.params.id, req.user!.userId);
      return sendSuccess(res, job);
    } catch (err) {
      next(err);
    }
  }

  static async create(req: Request, res: Response, next: NextFunction) {
    try {
      const job = await JobService.createJob(req.user!.userId, req.body);
      const statusCode = job.isDuplicate ? 200 : 201;
      return sendSuccess(res, job, statusCode);
    } catch (err) {
      next(err);
    }
  }

  static async createBatch(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await JobService.createBatchJobs(req.user!.userId, req.body);
      return sendSuccess(res, result, 201);
    } catch (err) {
      next(err);
    }
  }

  static async cancel(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await JobService.cancelJob(req.params.id, req.user!.userId, req.body);
      return sendSuccess(res, result);
    } catch (err) {
      next(err);
    }
  }

  static async retry(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await JobService.retryJob(req.params.id, req.user!.userId, req.body);
      return sendSuccess(res, result);
    } catch (err) {
      next(err);
    }
  }

  static async getExecutions(req: Request, res: Response, next: NextFunction) {
    try {
      const executions = await JobService.getJobExecutions(req.params.id, req.user!.userId);
      return sendSuccess(res, executions);
    } catch (err) {
      next(err);
    }
  }

  static async getLogs(req: Request, res: Response, next: NextFunction) {
    try {
      const logs = await JobService.getJobLogs(req.params.id, req.user!.userId);
      return sendSuccess(res, logs);
    } catch (err) {
      next(err);
    }
  }

  static async getRetries(req: Request, res: Response, next: NextFunction) {
    try {
      const retries = await JobService.getJobRetries(req.params.id, req.user!.userId);
      return sendSuccess(res, retries);
    } catch (err) {
      next(err);
    }
  }

  static async listJobTypes(req: Request, res: Response, next: NextFunction) {
    try {
      const types = jobRegistry.getAll();
      return sendSuccess(res, types);
    } catch (err) {
      next(err);
    }
  }
}
