export function utcDayKey(date = new Date()) {
  return date.toISOString().slice(0, 10);
}

// Per-provider, per-UTC-day request quota. Counters can be preloaded from a
// durable source (for example persisted agent run usage) through initialCounts
// keyed as `<provider>:<YYYY-MM-DD>`.
export function createDailyQuotaTracker({
  limit = 0,
  now = () => new Date(),
  initialCounts = {},
} = {}) {
  const maxRequests =
    Number.isInteger(limit) && limit >= 0 ? limit : 0;
  const counts = new Map(
    Object.entries(initialCounts).filter(
      ([key, value]) =>
        typeof key === 'string' && Number.isInteger(value) && value >= 0
    )
  );

  function keyFor(provider, date = now()) {
    return `${provider}:${utcDayKey(date)}`;
  }

  function get(provider) {
    return counts.get(keyFor(provider)) ?? 0;
  }

  function remaining(provider) {
    return Math.max(0, maxRequests - get(provider));
  }

  function tryConsume(provider) {
    if (typeof provider !== 'string' || provider.length === 0) {
      throw new TypeError('provider is required');
    }
    const key = keyFor(provider);
    const current = counts.get(key) ?? 0;
    if (current >= maxRequests) {
      return {
        allowed: false,
        provider,
        date: utcDayKey(now()),
        count: current,
        remaining: 0,
        limit: maxRequests,
      };
    }
    const next = current + 1;
    counts.set(key, next);
    return {
      allowed: true,
      provider,
      date: utcDayKey(now()),
      count: next,
      remaining: Math.max(0, maxRequests - next),
      limit: maxRequests,
    };
  }

  // Restore a higher durable count (for example after a process restart) without
  // ever lowering the live in-memory count for the current UTC day.
  function sync(provider, observedCount) {
    if (typeof provider !== 'string' || provider.length === 0) {
      throw new TypeError('provider is required');
    }
    if (!Number.isInteger(observedCount) || observedCount < 0) return;
    const key = keyFor(provider);
    const current = counts.get(key) ?? 0;
    if (observedCount > current) counts.set(key, observedCount);
  }

  function snapshot(providers = []) {
    const result = {};
    for (const provider of providers) {
      result[provider] = {
        date: utcDayKey(now()),
        count: get(provider),
        remaining: remaining(provider),
        limit: maxRequests,
      };
    }
    return result;
  }

  return {
    get limit() {
      return maxRequests;
    },
    get,
    remaining,
    tryConsume,
    sync,
    snapshot,
  };
}
