import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import authRoutes from './modules/auth/auth.routes.js';
import businessRoutes from './routes/businesses.js';
import registerTransactions from './routes/transactions.js';
import registerReports from './routes/reports.js';
import registerMembers from './routes/members.js';
import registerWorks from './routes/works.js';
import adminRoutes from './routes/admin.js';
import handleError from './middlewares/error.middleware.js';
import ApiError from './utils/ApiError.js';
import { sendSuccess } from './utils/ApiResponse.js';

morgan.token('path', req => req.originalUrl.split('?')[0]);

export default function createApp({ jwtSecret, logStream }) {
  const app = express();
  app.use(helmet());
  app.use(cors());
  if (logStream) app.use(morgan(':method :path :status :response-time ms', { stream: logStream }));
  app.use(express.json({ limit: '16kb' }));
  app.get('/api/health', (req, res) => sendSuccess(res, 200, 'API is running.'));
  app.use('/api/auth', authRoutes(jwtSecret));
  app.use('/api/admin', adminRoutes(jwtSecret));
  app.use('/api/businesses', businessRoutes(jwtSecret, router => {
    registerTransactions(router);
    registerReports(router);
    registerMembers(router);
    registerWorks(router);
  }));
  app.use((req, res, next) => next(new ApiError(404, 'Route not found.')));
  app.use(handleError);
  return app;
}
