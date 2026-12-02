import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { matchedData } from 'express-validator';
import { completePasswordReset } from '../../services/passwordReset.js';
import { sendSuccess } from '../../utils/ApiResponse.js';
import { requireAuth } from '../../middlewares/auth.middleware.js';
import validate from '../../middlewares/validate.middleware.js';
import { getAccount, loginAccount, registerAccount } from './auth.controller.js';
import { loginRules, registerRules, resetRules } from './auth.validator.js';

export default function authRoutes(secret) {
  const router = Router();
  const limit = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 30,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { success: false, message: 'Too many attempts. Try again later.', data: null },
  });

  router.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  router.post('/register', limit, registerRules, validate, registerAccount(secret));
  router.post('/login', limit, loginRules, validate, loginAccount(secret));
  router.post('/reset-password', limit, resetRules, validate, async (req, res) => {
    await completePasswordReset(matchedData(req));
    sendSuccess(res, 200, 'Password updated. Sign in with your new password.');
  });
  router.get('/me', requireAuth(secret), getAccount);
  return router;
}
