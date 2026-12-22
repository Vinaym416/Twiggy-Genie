import { randomUUID } from 'node:crypto';

const REQUEST_ID_PATTERN = /^[A-Za-z0-9._-]{1,128}$/;

export function resolveRequestId(headerValue, generate = randomUUID) {
  if (typeof headerValue === 'string' && REQUEST_ID_PATTERN.test(headerValue)) {
    return headerValue;
  }
  return generate();
}

export function createRequestIdMiddleware({ generate = randomUUID } = {}) {
  return function requestId(req, res, next) {
    const requestId = resolveRequestId(req.headers['x-request-id'], generate);
    req.id = requestId;
    res.setHeader('X-Request-Id', requestId);
    next();
  };
}
