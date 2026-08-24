import { Router } from 'express';
import { QueueController } from './queue.controller.js';
import { authenticate } from '../../middleware/auth.middleware.js';
import { validateBody, validateParams, validateQuery } from '../../middleware/validate.middleware.js';
import {
  createQueueSchema,
  updateQueueSchema,
  listQueuesQuerySchema,
  queueIdParamSchema,
} from './queue.schema.js';

const router = Router();

// All queue routes require authentication
router.use(authenticate);

router.get('/', validateQuery(listQueuesQuerySchema), QueueController.list);
router.post('/', validateBody(createQueueSchema), QueueController.create);
router.get('/:id', validateParams(queueIdParamSchema), QueueController.getById);
router.patch(
  '/:id',
  validateParams(queueIdParamSchema),
  validateBody(updateQueueSchema),
  QueueController.update
);
router.delete('/:id', validateParams(queueIdParamSchema), QueueController.delete);

// Queue control routes
router.post('/:id/pause', validateParams(queueIdParamSchema), QueueController.pause);
router.post('/:id/resume', validateParams(queueIdParamSchema), QueueController.resume);

// Queue statistics
router.get('/:id/stats', validateParams(queueIdParamSchema), QueueController.getStats);

export default router;
