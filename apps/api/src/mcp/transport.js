import { Router } from 'express';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { resolveWebOrigins } from '../config/env.js';
import { createMcpServer } from './tools.js';

function sendJsonRpcError(res, status, code, message) {
  res.status(status).json({
    jsonrpc: '2.0',
    error: { code, message },
    id: null,
  });
}

export function resolveAllowedOrigins(config) {
  return resolveWebOrigins(config);
}

export function createMcpRouter({ service, requireAuth, config, logger } = {}) {
  if (!service) {
    throw new TypeError('service is required');
  }
  if (typeof requireAuth !== 'function') {
    throw new TypeError('requireAuth is required');
  }
  if (!config?.WEB_ORIGIN) {
    throw new TypeError('config.WEB_ORIGIN is required');
  }

  const router = Router();
  const allowedOrigins = resolveAllowedOrigins(config);

  // Browser requests that include Origin must come from the configured web
  // origin. Non-browser MCP clients commonly omit Origin and are allowed.
  const validateOrigin = (req, res, next) => {
    const origin = req.headers.origin;
    if (origin !== undefined) {
      if (typeof origin !== 'string' || !allowedOrigins.includes(origin)) {
        sendJsonRpcError(res, 403, -32000, 'Invalid Origin header');
        return;
      }
    }
    next();
  };

  router.use('/mcp', validateOrigin);

  router.post('/mcp', requireAuth, async (req, res, next) => {
    // Stateless Streamable HTTP: create a fresh server and transport for every
    // request. Owner identity comes only from req.auth populated by requireAuth.
    const server = createMcpServer({
      service,
      auth: req.auth,
      logger,
      requestId: req.id,
    });
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
      enableDnsRebindingProtection: true,
      allowedOrigins,
    });

    let closed = false;
    const cleanup = () => {
      if (closed) return;
      closed = true;
      Promise.resolve()
        .then(() => transport.close())
        .catch(() => {});
      Promise.resolve()
        .then(() => server.close())
        .catch(() => {});
    };

    res.once('close', cleanup);
    res.once('finish', cleanup);

    try {
      await server.connect(transport);
      const parsedBody = req.body === undefined ? {} : req.body;
      await transport.handleRequest(req, res, parsedBody);
    } catch (err) {
      cleanup();
      if (res.headersSent) {
        const errorName =
          typeof err?.name === 'string' ? err.name.slice(0, 64) : 'Error';
        logger?.error?.(
          { request_id: req.id, error_name: errorName },
          'MCP request failed after headers sent'
        );
        if (!res.writableEnded) res.end();
        return;
      }
      next(err);
    }
  });

  // Stateless mode has no standalone GET SSE stream and no DELETE session.
  router.all('/mcp', (req, res) => {
    res.setHeader('Allow', 'POST');
    sendJsonRpcError(res, 405, -32000, 'Method not allowed.');
  });

  return router;
}
