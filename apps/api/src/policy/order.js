// Compressed simulator timeline from 02-Contracts-and-Safety.md.
// Elapsed time is measured in accelerated demo seconds; `eta_minutes` remains
// the real estimated delivery time stored on the order snapshot.
export const ORDER_TIMELINE_STEPS = Object.freeze([
  Object.freeze({ status: 'PLACED', offsetSeconds: 0 }),
  Object.freeze({ status: 'ACCEPTED', offsetSeconds: 10 }),
  Object.freeze({ status: 'PREPARING', offsetSeconds: 25 }),
  Object.freeze({ status: 'OUT_FOR_DELIVERY', offsetSeconds: 55 }),
  Object.freeze({ status: 'DELIVERED', offsetSeconds: 90 }),
]);

export const ORDER_STATUSES = Object.freeze([
  ...ORDER_TIMELINE_STEPS.map((step) => step.status),
  'CANCELLED',
]);

export const CANCELABLE_ORDER_STATUSES = Object.freeze(['PLACED', 'ACCEPTED']);

function toMillis(value, name) {
  const parsed = value instanceof Date ? value.getTime() : new Date(value).getTime();
  if (!Number.isFinite(parsed)) {
    throw new RangeError(`${name} must be a valid date`);
  }
  return parsed;
}

// Derives the current status from persisted timestamps only. A persisted
// cancelledAt is terminal and never advances. Clock skew before createdAt is
// treated as zero elapsed time (PLACED).
export function deriveOrderStatus(createdAt, cancelledAt, now = new Date()) {
  const createdMs = toMillis(createdAt, 'createdAt');
  const nowMs = toMillis(now, 'now');

  if (cancelledAt != null) {
    toMillis(cancelledAt, 'cancelledAt');
    return 'CANCELLED';
  }

  const elapsedMs = Math.max(0, nowMs - createdMs);
  for (let index = ORDER_TIMELINE_STEPS.length - 1; index >= 0; index -= 1) {
    const step = ORDER_TIMELINE_STEPS[index];
    if (elapsedMs >= step.offsetSeconds * 1000) {
      return step.status;
    }
  }
  return 'PLACED';
}

export function isOrderCancelable(status) {
  return CANCELABLE_ORDER_STATUSES.includes(status);
}

// Active orders expose the full deterministic schedule with a `completed`
// flag. Cancelled orders expose only the stages reached before cancellation
// plus the terminal CANCELLED event, so nothing appears to advance afterward.
export function buildOrderTimeline(createdAt, cancelledAt, now = new Date()) {
  const createdMs = toMillis(createdAt, 'createdAt');
  const nowMs = toMillis(now, 'now');

  if (cancelledAt != null) {
    const cancelledMs = toMillis(cancelledAt, 'cancelledAt');
    const cancelElapsedMs = Math.max(0, cancelledMs - createdMs);
    const events = [];

    for (const step of ORDER_TIMELINE_STEPS) {
      const offsetMs = step.offsetSeconds * 1000;
      if (offsetMs <= cancelElapsedMs) {
        events.push({
          status: step.status,
          offset_seconds: step.offsetSeconds,
          at: new Date(createdMs + offsetMs).toISOString(),
          completed: true,
        });
      }
    }

    events.push({
      status: 'CANCELLED',
      offset_seconds: cancelElapsedMs / 1000,
      at: new Date(cancelledMs).toISOString(),
      completed: true,
    });
    return events;
  }

  const elapsedMs = Math.max(0, nowMs - createdMs);
  return ORDER_TIMELINE_STEPS.map((step) => {
    const offsetMs = step.offsetSeconds * 1000;
    return {
      status: step.status,
      offset_seconds: step.offsetSeconds,
      at: new Date(createdMs + offsetMs).toISOString(),
      completed: elapsedMs >= offsetMs,
    };
  });
}
