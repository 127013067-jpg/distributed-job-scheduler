import { Request, Response, NextFunction } from 'express';
import { RetryPolicyService } from './retry-policy.service.js';
import { sendSuccess, sendPaginated } from '../../utils/response.js';

export class RetryPolicyController {
  static async list(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await RetryPolicyService.listRetryPolicies(req.user!.userId, req.query as any);
      return sendPaginated(res, result.items, result.page, result.limit, result.total);
    } catch (err) {
      next(err);
    }
  }

  static async getById(req: Request, res: Response, next: NextFunction) {
    try {
      const policy = await RetryPolicyService.getRetryPolicyById(req.params.id, req.user!.userId);
      return sendSuccess(res, policy);
    } catch (err) {
      next(err);
    }
  }

  static async create(req: Request, res: Response, next: NextFunction) {
    try {
      const policy = await RetryPolicyService.createRetryPolicy(req.user!.userId, req.body);
      return sendSuccess(res, policy, 201);
    } catch (err) {
      next(err);
    }
  }

  static async update(req: Request, res: Response, next: NextFunction) {
    try {
      const updated = await RetryPolicyService.updateRetryPolicy(
        req.params.id,
        req.user!.userId,
        req.body
      );
      return sendSuccess(res, updated);
    } catch (err) {
      next(err);
    }
  }

  static async delete(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await RetryPolicyService.deleteRetryPolicy(req.params.id, req.user!.userId);
      return sendSuccess(res, result);
    } catch (err) {
      next(err);
    }
  }

  static async preview(req: Request, res: Response, next: NextFunction) {
    try {
      const result = RetryPolicyService.previewCalculation(req.body);
      return sendSuccess(res, result);
    } catch (err) {
      next(err);
    }
  }
}
