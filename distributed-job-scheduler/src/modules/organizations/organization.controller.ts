import { Request, Response, NextFunction } from 'express';
import { OrganizationService } from './organization.service.js';
import { sendSuccess } from '../../utils/response.js';

export class OrganizationController {
  static async list(req: Request, res: Response, next: NextFunction) {
    try {
      const orgs = await OrganizationService.listUserOrganizations(req.user!.userId);
      return sendSuccess(res, orgs);
    } catch (err) {
      next(err);
    }
  }

  static async create(req: Request, res: Response, next: NextFunction) {
    try {
      const org = await OrganizationService.createOrganization(req.user!.userId, req.body);
      return sendSuccess(res, org, 201);
    } catch (err) {
      next(err);
    }
  }

  static async getById(req: Request, res: Response, next: NextFunction) {
    try {
      const org = await OrganizationService.getOrganizationById(req.params.id, req.user!.userId);
      return sendSuccess(res, org);
    } catch (err) {
      next(err);
    }
  }

  static async listMembers(req: Request, res: Response, next: NextFunction) {
    try {
      const members = await OrganizationService.listMembers(req.params.id, req.user!.userId);
      return sendSuccess(res, members);
    } catch (err) {
      next(err);
    }
  }

  static async addMember(req: Request, res: Response, next: NextFunction) {
    try {
      const member = await OrganizationService.addMember(req.params.id, req.user!.userId, req.body);
      return sendSuccess(res, member, 201);
    } catch (err) {
      next(err);
    }
  }

  static async updateMemberRole(req: Request, res: Response, next: NextFunction) {
    try {
      const updated = await OrganizationService.updateMemberRole(
        req.params.id,
        req.user!.userId,
        req.params.memberId,
        req.body
      );
      return sendSuccess(res, updated);
    } catch (err) {
      next(err);
    }
  }

  static async removeMember(req: Request, res: Response, next: NextFunction) {
    try {
      const result = await OrganizationService.removeMember(
        req.params.id,
        req.user!.userId,
        req.params.memberId
      );
      return sendSuccess(res, result);
    } catch (err) {
      next(err);
    }
  }
}
