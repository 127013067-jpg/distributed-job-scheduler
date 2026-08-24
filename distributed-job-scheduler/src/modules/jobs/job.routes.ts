import { Router } from 'express';
import { JobController } from './job.controller.js';
import { authenticate } from '../../middleware/auth.middleware.js';
import { validateBody, validateParams, validateQuery } from '../../middleware/validate.middleware.js';
import {
  createJobSchema,
  createBatchJobsSchema,
  listJobsQuerySchema,
  jobIdParamSchema,
  cancelJobSchema,
  retryJobSchema,
} from './job.schema.js';

const router = Router();

// All job routes require authentication
router.use(authenticate);

// Job collection routes
router.get('/', validateQuery(listJobsQuerySchema), JobController.list);
router.post('/', validateBody(createJobSchema), JobController.create);
router.post('/batch', validateBody(createBatchJobsSchema), JobController.createBatch);
router.get('/types', JobController.listJobTypes);

// Individual job routes
router.get('/:id', validateParams(jobIdParamSchema), JobController.getById);
router.post('/:id/cancel', validateParams(jobIdParamSchema), validateBody(cancelJobSchema), JobController.cancel);
router.post('/:id/retry', validateParams(jobIdParamSchema), validateBody(retryJobSchema), JobController.retry);
router.get('/:id/executions', validateParams(jobIdParamSchema), JobController.getExecutions);
router.get('/:id/logs', validateParams(jobIdParamSchema), JobController.getLogs);
router.get('/:id/retries', validateParams(jobIdParamSchema), JobController.getRetries);

export default router;
