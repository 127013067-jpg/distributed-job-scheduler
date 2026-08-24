import { Router } from 'express';
import { DLQController } from './dlq.controller.js';
import { authenticate } from '../../middleware/auth.middleware.js';
import { validateBody, validateParams, validateQuery } from '../../middleware/validate.middleware.js';
import {
  listDLQQuerySchema,
  dlqIdParamSchema,
  retryDLQSchema,
} from './dlq.schema.js';

const router = Router();

router.use(authenticate);

router.get('/', validateQuery(listDLQQuerySchema), DLQController.list);
router.get('/:id', validateParams(dlqIdParamSchema), DLQController.getById);
router.post('/:id/retry', validateParams(dlqIdParamSchema), validateBody(retryDLQSchema), DLQController.retry);
router.delete('/:id', validateParams(dlqIdParamSchema), DLQController.delete);

export default router;
