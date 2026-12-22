import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { loadConfig } from './config/env.js';
import { prisma } from './db/client.js';
import { HttpError, errorBody } from './auth/errors.js';
import { createAuthService } from './auth/service.js';
import { createRequireAuth } from './auth/middleware.js';
import { createAuthRouter } from './auth/routes.js';
import { createCommerceService } from './commerce/service.js';
import { createCommerceRouter } from './commerce/routes.js';

export function createApp({
  logger,
  db = prisma,
  config = loadConfig(),
  now = () => new Date(),
} = {}) {
  const app = express();

  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));

  app.use(
    rateLimit({
      windowMs: 15 * 60 * 1000,
      limit: 100,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      message: errorBody(429, 'RATE_LIMITED', 'Too many requests, please try again later.'),
    })
  );

  app.get('/health', (req, res) => {
    res.status(200).json({
      status: 'ok',
      uptime: process.uptime(),
      timestamp: new Date().toISOString(),
    });
  });

  const authService = createAuthService({ db, config, now });
  const requireAuth = createRequireAuth({ db, now });
  app.use(createAuthRouter({ service: authService, requireAuth }));

  const commerceService = createCommerceService({ db, now });
  app.use(createCommerceRouter({ service: commerceService, requireAuth }));

  app.use((req, res) => {
    res.status(404).json(errorBody(404, 'NOT_FOUND', 'Not found'));
  });

  app.use((err, req, res, next) => {
    if (res.headersSent) {
      return next(err);
    }

    const status = err.status || err.statusCode || 500;
    if (status >= 500) {
      logger?.error({ err }, 'Request failed');
    }

    const code =
      err instanceof HttpError
        ? err.code
        : status >= 500
          ? 'INTERNAL_ERROR'
          : err.type === 'entity.parse.failed'
            ? 'VALIDATION_FAILED'
            : typeof err.code === 'string'
              ? err.code
              : 'REQUEST_FAILED';

    res.status(status).json(
      errorBody(
        status,
        code,
        status >= 500 ? 'Internal server error' : err.message || 'Request failed'
      )
    );
  });

  return app;
}

export default createApp;
