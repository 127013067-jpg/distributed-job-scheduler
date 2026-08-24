import { Router } from 'express';
import { AuthController } from './auth.controller.js';
import { validateBody } from '../../middleware/validate.middleware.js';
import { authenticate } from '../../middleware/auth.middleware.js';
import { apiRateLimiter } from '../../middleware/rateLimit.middleware.js';
import { registerSchema, loginSchema } from './auth.schema.js';

const router = Router();

// Rate limit auth submission endpoints (max 30 per 1 minute)
const authLimiter = apiRateLimiter({ windowMs: 60 * 1000, max: 30 });

router.post('/register', authLimiter, validateBody(registerSchema), AuthController.register);
router.post('/login', authLimiter, validateBody(loginSchema), AuthController.login);
router.get('/me', authenticate, AuthController.me);

export default router;
