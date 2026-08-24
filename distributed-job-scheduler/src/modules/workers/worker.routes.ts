import { Router } from 'express';
import { WorkerController } from './worker.controller.js';
import { authenticate } from '../../middleware/auth.middleware.js';
import { validateBody, validateQuery } from '../../middleware/validate.middleware.js';
import {
  registerWorkerSchema,
  workerHeartbeatSchema,
  listWorkersQuerySchema,
} from './worker.schema.js';

const router = Router();

// Worker registration & heartbeat (can be authenticated by system / internal worker token or user)
router.post('/register', authenticate, validateBody(registerWorkerSchema), WorkerController.register);
router.post('/:id/heartbeat', authenticate, validateBody(workerHeartbeatSchema), WorkerController.heartbeat);

// Worker discovery & telemetry queries (protected by auth)
router.get('/', authenticate, validateQuery(listWorkersQuerySchema), WorkerController.listWorkers);
router.get('/:id', authenticate, WorkerController.getWorkerById);
router.get('/:id/heartbeats', authenticate, WorkerController.getWorkerHeartbeats);

export default router;
