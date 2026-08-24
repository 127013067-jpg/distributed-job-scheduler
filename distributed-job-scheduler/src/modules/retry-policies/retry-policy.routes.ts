import { Router } from 'express';
import { RetryPolicyController } from './retry-policy.controller.js';
import { authenticate } from '../../middleware/auth.middleware.js';
import { validateBody, validateParams, validateQuery } from '../../middleware/validate.middleware.js';
import {
  createRetryPolicySchema,
  updateRetryPolicySchema,
  listRetryPoliciesQuerySchema,
  retryPolicyIdParamSchema,
  previewRetryPolicySchema,
} from './retry-policy.schema.js';

const router = Router();

// All retry-policy routes require authentication
router.use(authenticate);

router.get('/', validateQuery(listRetryPoliciesQuerySchema), RetryPolicyController.list);
router.post('/', validateBody(createRetryPolicySchema), RetryPolicyController.create);
router.post('/preview', validateBody(previewRetryPolicySchema), RetryPolicyController.preview);
router.get('/:id', validateParams(retryPolicyIdParamSchema), RetryPolicyController.getById);
router.patch(
  '/:id',
  validateParams(retryPolicyIdParamSchema),
  validateBody(updateRetryPolicySchema),
  RetryPolicyController.update
);
router.delete('/:id', validateParams(retryPolicyIdParamSchema), RetryPolicyController.delete);

export default router;
