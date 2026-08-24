import { Router } from 'express';
import { ProjectController } from './project.controller.js';
import { authenticate } from '../../middleware/auth.middleware.js';
import { validateBody, validateParams, validateQuery } from '../../middleware/validate.middleware.js';
import {
  createProjectSchema,
  updateProjectSchema,
  listProjectsQuerySchema,
  projectIdParamSchema,
} from './project.schema.js';

const router = Router();

// All project routes require authentication
router.use(authenticate);

router.get('/', validateQuery(listProjectsQuerySchema), ProjectController.list);
router.post('/', validateBody(createProjectSchema), ProjectController.create);
router.get('/:id', validateParams(projectIdParamSchema), ProjectController.getById);
router.patch(
  '/:id',
  validateParams(projectIdParamSchema),
  validateBody(updateProjectSchema),
  ProjectController.update
);
router.delete('/:id', validateParams(projectIdParamSchema), ProjectController.delete);

export default router;
