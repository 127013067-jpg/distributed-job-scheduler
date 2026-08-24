import { Router } from 'express';
import { MetricsController } from './metrics.controller.js';
import { authenticate } from '../../middleware/auth.middleware.js';

const router = Router();

router.use(authenticate);

router.get('/reliability', MetricsController.getReliabilityMetrics);

export default router;
