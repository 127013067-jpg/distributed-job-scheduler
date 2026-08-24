import { Request, Response, NextFunction } from 'express';
import { AuditService } from './audit.service.js';
import { sendPaginated } from '../../utils/response.js';

export class AuditController {
  static async listByOrganization(req: Request, res: Response, next: NextFunction) {
    try {
      const page = req.query.page ? parseInt(req.query.page as string, 10) : 1;
      const limit = req.query.limit ? parseInt(req.query.limit as string, 10) : 20;
      const { total, items } = await AuditService.listByOrganization(req.params.id, page, limit);
      return sendPaginated(res, items, page, limit, total);
    } catch (err) {
      next(err);
    }
  }
}
