export const HIGH_VALUE_THRESHOLD = 2000;
export const CONFIRMATION_TTL_MS = 5 * 60 * 1000;

function assertTotal(total) {
  if (!Number.isInteger(total) || total < 0) {
    throw new RangeError('total must be a non-negative integer');
  }
}

// "Above Rs 2000" means strictly greater than 2000; exactly 2000 needs one
// approval, 2001+ needs the two-stage confirmation flow.
export function requiresSecondConfirmation(total) {
  assertTotal(total);
  return total > HIGH_VALUE_THRESHOLD;
}

export function approvalsRequiredFor(total) {
  assertTotal(total);
  return requiresSecondConfirmation(total) ? 2 : 1;
}

export function approvalsRemaining(stage, total) {
  assertTotal(total);
  if (stage === 'SECOND') return 1;
  if (stage === 'INITIAL') return approvalsRequiredFor(total);
  return 0;
}

export function isConfirmationExpired(expiresAt, now = new Date()) {
  const expiresMs =
    expiresAt instanceof Date ? expiresAt.getTime() : new Date(expiresAt).getTime();
  const nowMs = now instanceof Date ? now.getTime() : new Date(now).getTime();
  if (!Number.isFinite(expiresMs) || !Number.isFinite(nowMs)) {
    throw new RangeError('expiresAt and now must be valid dates');
  }
  return expiresMs <= nowMs;
}
