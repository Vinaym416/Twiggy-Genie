import { fileURLToPath } from 'node:url';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { loadConfig } from './config/env.js';
import { resolveWebOrigins } from './config/env.js';
import { prisma } from './db/client.js';
import { HttpError, errorBody } from './auth/errors.js';
import { createAuthService } from './auth/service.js';
import { createRequireAuth, browserToken } from './auth/middleware.js';
import { createAuthRouter } from './auth/routes.js';
import { createCommerceService } from './commerce/service.js';
import { createCommerceRouter } from './commerce/routes.js';
import { createGroupService } from './commerce/group-service.js';
import { createGroupRouter } from './commerce/group-routes.js';
import { createAgentService } from './agent/agent-service.js';
import { createChatRouter, createOrderEventsRouter } from './chat/routes.js';
import { createMcpRouter } from './mcp/transport.js';
import { createRequestIdMiddleware } from './middleware/request-id.js';

function safeErrorName(err) {
  return typeof err?.name === 'string' ? err.name.slice(0, 64) : 'Error';
}

function safeErrorCode(err) {
  return typeof err?.code === 'string' && /^[A-Z0-9_]{1,64}$/.test(err.code)
    ? err.code
    : undefined;
}

export function createApp({
  logger,
  db = prisma,
  config = loadConfig(),
  now = () => new Date(),
  orderSse = {},
} = {}) {
  const app = express();

  app.disable('x-powered-by');
  if (config.TRUST_PROXY > 0) {
    app.set('trust proxy', config.TRUST_PROXY);
  }
  app.use(createRequestIdMiddleware());

  const webOrigins = resolveWebOrigins(config);
  app.use((req, res, next) => {
    const origin = req.get('Origin');
    if (origin) {
      res.vary('Origin');
      if (webOrigins.includes(origin)) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Accept, Authorization, Content-Type, X-Twiggy-Web, X-Twiggy-Session');
      }
    }
    if (
      origin &&
      !webOrigins.includes(origin) &&
      !req.path.startsWith('/mcp') &&
      ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)
    ) {
      return res
        .status(403)
        .json(errorBody(403, 'INVALID_ORIGIN', 'Invalid request origin'));
    }
    // Cookie requests are first-party through Vite/Vercel. All mutations
    // require both an exact trusted Origin and a non-simple custom header.
    if (req.path.startsWith('/api')) {
      res.setHeader('Cache-Control', 'no-store');
      if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) &&
          (browserToken(req) || req.get('X-Twiggy-Web') === '1') &&
          (!webOrigins.includes(origin) || req.get('X-Twiggy-Web') !== '1')) {
        return res.status(403).json(errorBody(403, 'CSRF_REJECTED', 'Invalid browser request'));
      }
    }
    if (req.method === 'OPTIONS') {
      return res.sendStatus(origin && !webOrigins.includes(origin) ? 403 : 204);
    }
    next();
  });

  if (logger) {
    app.use((req, res, next) => {
      const startedAt = process.hrtime.bigint();
      const request = { request_id: req.id, method: req.method, path: req.path };
      logger.info?.({ ...request, event: 'http.request' }, 'request received');
      const logResponse = () => {
        res.off('finish', logResponse);
        res.off('close', logResponse);
        const entry = {
          ...request,
          event: 'http.response',
          outcome: res.writableFinished ? 'completed' : 'interrupted',
          status: res.headersSent ? res.statusCode : null,
          content_type: res.getHeader('content-type'),
          duration_ms: Number(process.hrtime.bigint() - startedAt) / 1e6,
        };
        if (res.locals.errorCode) {
          entry.error_code = res.locals.errorCode;
        }
        logger.info?.(entry, res.writableFinished ? 'request completed' : 'request interrupted');
      };
      res.once('finish', logResponse);
      res.once('close', logResponse);
      next();
    });
  }

  app.use(express.json({ limit: '1mb' }));

  // Prevent one evaluator or the internal MCP client from consuming the
  // entire service's allowance. Unauthenticated requests retain the tight IP
  // limit; authenticated traffic is still bounded by IP and by verified user.
  const limited = (req, res) => {
    res.locals.errorCode = 'RATE_LIMITED';
    res.status(429).json(errorBody(429, 'RATE_LIMITED', 'Too many requests, please try again later.'));
  };
  const limiterDefaults = { windowMs: 15 * 60 * 1000, standardHeaders: 'draft-8', legacyHeaders: false, handler: limited };
  const publicAuthPath = req => ['/api/auth/signup', '/api/auth/login', '/api/eval/token'].includes(req.path);
  const hasBearer = req => /^Bearer\s+\S+$/i.test(req.get('Authorization') || '') || Boolean(browserToken(req));
  app.use(rateLimit({ ...limiterDefaults, limit: 100, skip: req => hasBearer(req) && !publicAuthPath(req) }));
  app.use(rateLimit({ ...limiterDefaults, limit: 1500, skip: req => !hasBearer(req) || publicAuthPath(req) }));
  const verifiedUserLimiter = rateLimit({ ...limiterDefaults, limit: 100, keyGenerator: req => req.auth.user.id });

  app.get('/health', async (req, res) => {
    try {
      await db.$queryRaw`SELECT 1`;
      res.status(200).json({
        status: 'ok',
        uptime: process.uptime(),
        timestamp: now().toISOString(),
      });
    } catch {
      res.locals.errorCode = 'DEPENDENCY_UNAVAILABLE';
      res.status(503).json({
        ...errorBody(503, 'DEPENDENCY_UNAVAILABLE', 'Database unavailable'),
        status: 'unavailable',
        timestamp: now().toISOString(),
      });
    }
  });

  const authService = createAuthService({ db, config, now });
  const authenticate = createRequireAuth({ db, now });
  const requireAuth = (req, res, next) => authenticate(req, res, err => {
    if (err) return next(err);
    return verifiedUserLimiter(req, res, next);
  });
  app.use(createAuthRouter({ service: authService, requireAuth, config }));

  const commerceService = createCommerceService({ db, now });
  app.use(createCommerceRouter({ service: commerceService, requireAuth }));
  app.use(createGroupRouter({ service: createGroupService({ db, now }), requireAuth }));

  const agentService = createAgentService({
    db,
    config,
    now,
    orderHistory: (userId) => commerceService.listOrders(userId),
    orderDetails: (userId, orderId) => commerceService.getOrder(userId, orderId),
  });
  app.use(createChatRouter({ service: agentService, requireAuth, authService }));
  app.use(
    createOrderEventsRouter({
      service: commerceService,
      requireAuth,
      now,
      ...(Number.isFinite(orderSse?.heartbeatMs)
        ? { heartbeatMs: orderSse.heartbeatMs }
        : {}),
      ...(Number.isFinite(orderSse?.pollMs)
        ? { pollMs: orderSse.pollMs }
        : {}),
    })
  );
  app.use(
    createMcpRouter({
      service: commerceService,
      requireAuth,
      config,
      logger,
    })
  );

  const webDist = fileURLToPath(new URL('../../web/src/dist/', import.meta.url));
  app.use(express.static(webDist, {index:false}));
  app.get(['/', '/login', '/signup', '/genie', '/settings', '/orders', '/connect'], (req,res,next) => {
    res.sendFile('index.html', {root:webDist}, err => { if(err) next(err.status === 404 ? undefined : err); });
  });

  app.use((req, res) => {
    res.locals.errorCode = 'NOT_FOUND';
    res.status(404).json(errorBody(404, 'NOT_FOUND', 'Not found'));
  });

  app.use((err, req, res, next) => {
    if (res.headersSent) {
      return next(err);
    }

    const status = err.status || err.statusCode || 500;
    const code =
      err instanceof HttpError
        ? err.code
        : status >= 500
          ? 'INTERNAL_ERROR'
          : err.type === 'entity.parse.failed' || err.type === 'entity.too.large'
            ? 'VALIDATION_FAILED'
            : typeof err.code === 'string'
              ? err.code
              : 'REQUEST_FAILED';
    const message =
      status >= 500
        ? 'Internal server error'
        : err.type === 'entity.too.large'
          ? 'Request body too large'
          : err.type === 'entity.parse.failed'
            ? 'Invalid JSON body'
            : err.message || 'Request failed';

    res.locals.errorCode = code;

    if (status >= 500) {
      const errorCode = safeErrorCode(err);
      logger?.error?.(
        {
          request_id: req.id,
          method: req.method,
          path: req.path,
          status,
          error_name: safeErrorName(err),
          ...(errorCode ? { error_code: errorCode } : {}),
        },
        'Request failed'
      );
    }

    res.status(status).json(errorBody(status, code, message));
  });

  return app;
}

export default createApp;
