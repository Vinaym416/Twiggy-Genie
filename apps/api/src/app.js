import express from 'express';
import { rateLimit } from 'express-rate-limit';

export function createApp({ logger } = {}) {
  const app = express();

  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));

  app.use(
    rateLimit({
      windowMs: 15 * 60 * 1000,
      limit: 100,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      message: { error: 'Too many requests, please try again later.' },
    })
  );

  app.get('/health', (req, res) => {
    res.status(200).json({
      status: 'ok',
      uptime: process.uptime(),
      timestamp: new Date().toISOString(),
    });
  });

  app.use((req, res) => {
    res.status(404).json({ error: 'Not found' });
  });

  app.use((err, req, res, next) => {
    if (res.headersSent) {
      return next(err);
    }

    const status = err.status || err.statusCode || 500;
    if (status >= 500) {
      logger?.error({ err }, 'Request failed');
    }

    res.status(status).json({
      error: status >= 500 ? 'Internal server error' : err.message || 'Request failed',
    });
  });

  return app;
}

export default createApp;
