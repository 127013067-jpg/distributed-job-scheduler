import { Request, Response, NextFunction } from 'express';
import { ProjectService } from './project.service.js';
import { sendSuccess, sendPaginated } from '../../utils/response.js';

export class ProjectController {
  static async list(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await ProjectService.listProjects(req.user!.userId, req.query as any);
      return sendPaginated(res, result.items, result.page, result.limit, result.total);
    } catch (err) {
      next(err);
    }
  }

  static async create(req: Request, res: Response, next: NextFunction) {
    try {
      const project = await ProjectService.createProject(req.user!.userId, req.body);
      return sendSuccess(res, project, 201);
    } catch (err) {
      next(err);
    }
  }

  static async getById(req: Request, res: Response, next: NextFunction) {
    try {
      const project = await ProjectService.getProjectById(req.params.id, req.user!.userId);
      return sendSuccess(res, project);
    } catch (err) {
      next(err);
    }
  }

  static async update(req: Request, res: Response, next: NextFunction) {
    try {
      const updated = await ProjectService.updateProject(req.params.id, req.user!.userId, req.body);
      return sendSuccess(res, updated);
    } catch (err) {
      next(err);
    }
  }

  static async delete(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await ProjectService.deleteProject(req.params.id, req.user!.userId);
      return sendSuccess(res, result);
    } catch (err) {
      next(err);
    }
  }
}
