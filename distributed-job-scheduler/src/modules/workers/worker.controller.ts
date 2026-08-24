import { Request, Response } from 'express';
import { WorkerService } from './worker.service.js';
import {
  registerWorkerSchema,
  workerHeartbeatSchema,
  listWorkersQuerySchema,
} from './worker.schema.js';
import { sendSuccess } from '../../utils/response.js';

export class WorkerController {
  static async register(req: Request, res: Response) {
    const validated = registerWorkerSchema.parse(req.body);
    const worker = await WorkerService.register(validated);
    return sendSuccess(res, worker, 201);
  }

  static async heartbeat(req: Request, res: Response) {
    const { id } = req.params;
    const validated = workerHeartbeatSchema.parse(req.body);
    const result = await WorkerService.heartbeat(id, validated);
    return sendSuccess(res, result);
  }

  static async listWorkers(req: Request, res: Response) {
    const query = listWorkersQuerySchema.parse(req.query);
    const result = await WorkerService.listWorkers(query);
    return sendSuccess(res, result.items, 200, {
      page: result.page,
      limit: result.limit,
      total: result.total,
      totalPages: result.totalPages,
    });
  }

  static async getWorkerById(req: Request, res: Response) {
    const { id } = req.params;
    const worker = await WorkerService.getWorkerById(id);
    return sendSuccess(res, worker);
  }

  static async getWorkerHeartbeats(req: Request, res: Response) {
    const { id } = req.params;
    const limit = req.query.limit ? parseInt(req.query.limit as string, 10) : 50;
    const heartbeats = await WorkerService.getWorkerHeartbeats(id, limit);
    return sendSuccess(res, heartbeats);
  }
}
