import { Router } from 'express';
import { z } from 'zod';
import { HttpError } from '../auth/errors.js';

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const optionalUuid = z
  .union([z.string().regex(UUID_PATTERN, 'Invalid id'), z.null()])
  .optional();
const optionalApprovalId = z
  .union([z.string().trim().min(1).max(512), z.null()])
  .optional();

const chatBodySchema = z
  .object({
    conversation_id: optionalUuid,
    text: z.string().trim().min(1).max(2000),
    approval_id: optionalApprovalId,
  })
  .strict();

function validationError(error) {
  const issue = error.issues[0];
  const field = issue.path.join('.') || 'body';
  return new HttpError(400, 'VALIDATION_FAILED', `${field}: ${issue.message}`);
}

function validateChatBody(raw) {
  const result = chatBodySchema.safeParse(raw);
  if (!result.success) throw validationError(result.error);
  const { text, conversation_id, approval_id } = result.data;
  return {
    text,
    ...(conversation_id ? { conversationId: conversation_id } : {}),
    ...(approval_id ? { approvalId: approval_id } : {}),
  };
}

function bearerToken(req) {
  const header = req.headers.authorization;
  const match =
    typeof header === 'string' ? header.match(/^Bearer\s+(.+)$/i) : null;
  const token = match?.[1]?.trim();
  if (!token) {
    throw new HttpError(401, 'UNAUTHENTICATED', 'Authentication required');
  }
  return token;
}

function safeStreamError(err) {
  const status = Number.isInteger(err?.status) ? err.status : 500;
  const code =
    typeof err?.code === 'string' && /^[A-Z0-9_]{1,64}$/.test(err.code)
      ? err.code
      : status >= 500
        ? 'INTERNAL_ERROR'
        : 'REQUEST_FAILED';
  const message =
    status >= 500
      ? 'The request could not be completed.'
      : typeof err?.message === 'string'
        ? err.message.slice(0, 240)
        : 'Request failed';
  return { code, message };
}

export function createChatRouter({ service, requireAuth, authService } = {}) {
  if (!service) throw new TypeError('service is required');
  if (typeof requireAuth !== 'function') {
    throw new TypeError('requireAuth is required');
  }
  const router = Router();

  router.post('/api/chat', requireAuth, async (req, res) => {
    const data = validateChatBody(req.body);
    const internal = req.auth.cookieAuth ? await authService.createMcpToken(req.auth.session) : null;
    const token = internal?.token || bearerToken(req);
    const controller = new AbortController();
    let started = false;
    let completed = false;
    let streamClosed = false;
    let lastTurnId = null;

    const writeEvent = (event) => {
      if (streamClosed || res.writableEnded) return;
      if (!started) {
        started = true;
        res.status(200);
        res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache, no-store, no-transform');
        res.setHeader('X-Accel-Buffering', 'no');
        if (typeof res.flushHeaders === 'function') res.flushHeaders();
      }
      if (event && typeof event.turn_id === 'string') {
        lastTurnId = event.turn_id;
      }
      res.write(`${JSON.stringify(event)}\n`);
    };

    const onClose = () => {
      if (!res.writableEnded) {
        streamClosed = true;
        controller.abort();
      }
    };
    res.on('close', onClose);

    try {
      await service.runTurn({
        userId: req.auth.user.id,
        token,
        text: data.text,
        ...(data.conversationId
          ? { conversationId: data.conversationId }
          : {}),
        ...(data.approvalId ? { approvalId: data.approvalId } : {}),
        onEvent: writeEvent,
        signal: controller.signal,
      });
      completed = true;
    } catch (err) {
      if (!started) {
        // Authentication, validation, ownership and busy-turn errors are
        // returned as ordinary JSON HTTP errors before the stream starts.
        throw err;
      }
      const safe = safeStreamError(err);
      res.locals.errorCode = safe.code;
      writeEvent({
        type: 'error',
        turn_id: lastTurnId,
        timestamp: new Date().toISOString(),
        code: safe.code,
        message: safe.message,
      });
    } finally {
      res.off('close', onClose);
      // The short-lived credential is invalidated before closing a successful stream.
      if (internal) await authService.logout(internal.id).catch(() => {});
      if ((started || completed) && !res.writableEnded) res.end();
    }
  });

  router.get('/api/chat/conversations', requireAuth, async (req, res) => {
    res.status(200).json(await service.listConversations(req.auth.user.id));
  });

  router.get('/api/chat/conversations/:id', requireAuth, async (req, res) => {
    const result = await service.getConversation(
      req.auth.user.id,
      req.params.id
    );
    res.status(200).json(result);
  });

  return router;
}

function orderSnapshot(order) {
  return {
    order_id: order.order_id,
    status: order.status,
    total: order.total,
    currency: order.currency,
    eta_minutes: order.eta_minutes,
    item_count: order.item_count,
    cancelable: order.cancelable,
    placed_at: order.placed_at,
    cancelled_at: order.cancelled_at,
    restaurant: order.restaurant,
    timeline: order.timeline,
  };
}

function isTerminalOrderStatus(status) {
  return status === 'DELIVERED' || status === 'CANCELLED';
}

function writeSseEvent(res, event, data) {
  if (res.writableEnded) return;
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

export function createOrderEventsRouter({
  service,
  requireAuth,
  heartbeatMs = 15000,
  pollMs = 1000,
  now = () => new Date(),
} = {}) {
  if (!service) throw new TypeError('service is required');
  if (typeof requireAuth !== 'function') {
    throw new TypeError('requireAuth is required');
  }
  const router = Router();
  const safeHeartbeat =
    Number.isFinite(heartbeatMs) && heartbeatMs >= 10
      ? Math.round(heartbeatMs)
      : 15000;
  const safePoll =
    Number.isFinite(pollMs) && pollMs >= 10 ? Math.round(pollMs) : 1000;

  router.get('/api/orders/:id/events', requireAuth, async (req, res, next) => {
    const userId = req.auth.user.id;
    const orderId = req.params.id;
    let initial;
    try {
      // Owner scoping, id validation and existence are checked before SSE
      // headers so another user's order never opens a stream.
      initial = await service.getOrder(userId, orderId);
    } catch (err) {
      next(err);
      return;
    }

    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-store, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    if (typeof res.flushHeaders === 'function') res.flushHeaders();

    let closed = false;
    let polling = false;
    let heartbeatTimer = null;
    let pollTimer = null;
    let lastStatus = initial.status;
    let lastSnapshotKey = JSON.stringify(orderSnapshot(initial));

    const cleanup = () => {
      if (closed) return;
      closed = true;
      if (heartbeatTimer) clearInterval(heartbeatTimer);
      if (pollTimer) clearInterval(pollTimer);
      res.off('close', onClose);
    };
    const onClose = () => {
      cleanup();
    };
    res.on('close', onClose);
    res.once('finish', cleanup);

    const initialSnapshot = orderSnapshot(initial);
    writeSseEvent(res, 'snapshot', {
      type: 'snapshot',
      timestamp: now().toISOString(),
      ...initialSnapshot,
    });
    if (isTerminalOrderStatus(initial.status)) {
      cleanup();
      if (!res.writableEnded) res.end();
      return;
    }

    heartbeatTimer = setInterval(() => {
      if (closed) return;
      writeSseEvent(res, 'heartbeat', {
        type: 'heartbeat',
        order_id: initial.order_id,
        status: lastStatus,
        timestamp: now().toISOString(),
      });
    }, safeHeartbeat);
    heartbeatTimer.unref?.();

    pollTimer = setInterval(async () => {
      if (closed || polling) return;
      polling = true;
      try {
        const current = await service.getOrder(userId, initial.order_id);
        if (closed) return;
        const snapshot = orderSnapshot(current);
        const key = JSON.stringify(snapshot);
        if (key === lastSnapshotKey) return;
        const previousStatus = lastStatus;
        lastSnapshotKey = key;
        lastStatus = current.status;
        writeSseEvent(res, 'status', {
          type: 'status',
          timestamp: now().toISOString(),
          previous_status: previousStatus,
          ...snapshot,
        });
        if (isTerminalOrderStatus(current.status)) {
          cleanup();
          if (!res.writableEnded) res.end();
        }
      } catch {
        if (closed) return;
        res.locals.errorCode = 'DEPENDENCY_UNAVAILABLE';
        writeSseEvent(res, 'error', {
          type: 'error',
          timestamp: now().toISOString(),
          code: 'DEPENDENCY_UNAVAILABLE',
          message: 'Order status is temporarily unavailable.',
        });
        cleanup();
        if (!res.writableEnded) res.end();
      } finally {
        polling = false;
      }
    }, safePoll);
    pollTimer.unref?.();
  });

  return router;
}
