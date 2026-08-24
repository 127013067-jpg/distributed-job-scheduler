import { Router } from 'express';
import { ScheduledJobController } from './scheduled-job.controller.js';
import { authenticate } from '../../middleware/auth.middleware.js';
import { validateBody, validateParams, validateQuery } from '../../middleware/validate.middleware.js';
import {
  createScheduledJobSchema,
  updateScheduledJobSchema,
  listScheduledJobsQuerySchema,
  scheduledJobIdParamSchema,
} from './scheduled-job.schema.js';

const router = Router();

// All scheduled job routes require authentication
router.use(authenticate);

router.get('/', validateQuery(listScheduledJobsQuerySchema), ScheduledJobController.list);
router.post('/', validateBody(createScheduledJobSchema), ScheduledJobController.create);
router.get('/:id', validateParams(scheduledJobIdParamSchema), ScheduledJobController.getById);
router.patch(
  '/:id',
  validateParams(scheduledJobIdParamSchema),
  validateBody(updateScheduledJobSchema),
  ScheduledJobController.update
);
router.delete('/:id', validateParams(scheduledJobIdParamSchema), ScheduledJobController.delete);
router.post('/:id/pause', validateParams(scheduledJobIdParamSchema), ScheduledJobController.pause);
router.post('/:id/resume', validateParams(scheduledJobIdParamSchema), ScheduledJobController.resume);

export default router;
