import { createDailyQuotaTracker, utcDayKey } from './quota.js';

export const MODEL_FALLBACK_REASONS = Object.freeze({
  RULES_MODE: 'MODEL_MODE_RULES',
  NOT_CONFIGURED: 'MODEL_NOT_CONFIGURED',
  ENDPOINT_NOT_ALLOWED: 'MODEL_ENDPOINT_NOT_ALLOWED',
  QUOTA_EXCEEDED: 'DAILY_QUOTA_EXCEEDED',
  TIMEOUT: 'PROVIDER_TIMEOUT',
  RATE_LIMITED: 'PROVIDER_RATE_LIMITED',
  HTTP_ERROR: 'PROVIDER_HTTP_ERROR',
  NETWORK_ERROR: 'PROVIDER_NETWORK_ERROR',
  PROTOCOL_ERROR: 'PROVIDER_PROTOCOL_ERROR',
});

export const ALLOWED_MODEL_HOSTS = Object.freeze({
  'api.groq.com': 'groq',
  'openrouter.ai': 'openrouter',
});

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
const MAX_TOOL_CALLS = 8;
const MAX_TOOL_ARGUMENT_BYTES = 20_000;
const MAX_COMPLETION_TOKENS = 1024;
const MAX_RETRY_WAIT_MS = 5_000;
const TOOL_NAME_PATTERN = /^[a-z_][a-z0-9_]{0,63}$/;

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isPlainObject(value) {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.getPrototypeOf(value) === Object.prototype
  );
}

// Validate the configured provider endpoint. User input is never accepted for
// base URL or model ID; only server-side env values reach this function.
export function resolveModelEndpoint(baseUrl) {
  if (typeof baseUrl !== 'string' || baseUrl.trim() === '') {
    throw new Error('MODEL_BASE_URL is not configured');
  }

  let url;
  try {
    url = new URL(baseUrl.trim());
  } catch {
    throw new Error('MODEL_BASE_URL must be a valid URL');
  }

  if (url.username || url.password) {
    throw new Error('MODEL_BASE_URL must not include credentials');
  }
  if (url.search || url.hash) {
    throw new Error('MODEL_BASE_URL must not include query or hash components');
  }

  const host = url.hostname.toLowerCase();
  const isLocal = LOCAL_HOSTS.has(host);
  if (url.protocol !== 'https:' && !(isLocal && url.protocol === 'http:')) {
    throw new Error('MODEL_BASE_URL must use HTTPS (HTTP is allowed only for localhost)');
  }

  const hostProvider = ALLOWED_MODEL_HOSTS[host];
  if (!hostProvider && !isLocal) {
    throw new Error('MODEL_BASE_URL host is not an allowlisted provider');
  }

  const pathname = url.pathname.replace(/\/+$/, '');
  if (pathname.endsWith('/chat/completions')) {
    throw new Error('MODEL_BASE_URL must exclude /chat/completions');
  }

  const baseUrlNormalized = `${url.origin}${pathname}`;
  return {
    provider: hostProvider ?? 'local',
    host,
    baseUrl: baseUrlNormalized,
    endpoint: `${baseUrlNormalized}/chat/completions`,
  };
}

export function parseRetryAfterMs(value, nowDate = new Date()) {
  if (typeof value !== 'string' || value.trim() === '') return null;
  const trimmed = value.trim();

  if (/^\d+$/.test(trimmed)) {
    const seconds = Number.parseInt(trimmed, 10);
    if (!Number.isFinite(seconds) || seconds < 0) return null;
    return seconds * 1000;
  }

  const timestamp = Date.parse(trimmed);
  if (!Number.isFinite(timestamp)) return null;
  return Math.max(0, timestamp - nowDate.getTime());
}

function normalizeUsage(usage) {
  const safeInt = (value) =>
    Number.isInteger(value) && value >= 0 ? value : 0;
  const promptTokens = safeInt(usage?.prompt_tokens);
  const completionTokens = safeInt(usage?.completion_tokens);
  const totalTokens =
    Number.isInteger(usage?.total_tokens) && usage.total_tokens >= 0
      ? usage.total_tokens
      : promptTokens + completionTokens;
  return { promptTokens, completionTokens, totalTokens };
}

function parseToolCalls(rawToolCalls) {
  if (rawToolCalls == null) return [];
  if (!Array.isArray(rawToolCalls) || rawToolCalls.length > MAX_TOOL_CALLS) {
    throw new Error('Invalid tool_calls array');
  }

  const seenIds = new Set();
  const toolCalls = [];

  for (const raw of rawToolCalls) {
    if (!isPlainObject(raw)) throw new Error('Invalid tool call entry');
    if (raw.type !== undefined && raw.type !== 'function') {
      throw new Error('Unsupported tool call type');
    }
    if (
      typeof raw.id !== 'string' ||
      raw.id.trim() === '' ||
      raw.id.length > 128 ||
      seenIds.has(raw.id)
    ) {
      throw new Error('Invalid or duplicate tool call id');
    }
    const fn = raw.function;
    if (!isPlainObject(fn)) throw new Error('Missing tool function');
    if (typeof fn.name !== 'string' || !TOOL_NAME_PATTERN.test(fn.name)) {
      throw new Error('Invalid tool name');
    }
    if (typeof fn.arguments !== 'string') {
      throw new Error('Tool arguments must be a JSON string');
    }
    if (Buffer.byteLength(fn.arguments, 'utf8') > MAX_TOOL_ARGUMENT_BYTES) {
      throw new Error('Tool arguments too large');
    }

    let args;
    try {
      args = JSON.parse(fn.arguments);
    } catch {
      throw new Error('Tool arguments are not valid JSON');
    }
    if (!isPlainObject(args)) {
      throw new Error('Tool arguments must be a JSON object');
    }

    seenIds.add(raw.id);
    toolCalls.push({ id: raw.id, name: fn.name, args });
  }

  return toolCalls;
}

export function createModelAdapter({
  config = {},
  fetch: fetchImpl = globalThis.fetch,
  now = () => new Date(),
  sleep = defaultSleep,
  quotaTracker,
} = {}) {
  const configuredMode = config.MODEL_MODE === 'llm' ? 'llm' : 'rules';
  const defaultTimeoutMs =
    Number.isInteger(config.MODEL_TIMEOUT_MS) && config.MODEL_TIMEOUT_MS >= 100
      ? Math.min(config.MODEL_TIMEOUT_MS, 120000)
      : 8000;

  let endpoint = null;
  let endpointError = null;
  if (configuredMode === 'llm') {
    try {
      endpoint = resolveModelEndpoint(config.MODEL_BASE_URL);
    } catch (err) {
      endpointError = err.message;
    }
  }

  const providerName = endpoint?.provider ?? null;
  const tracker =
    quotaTracker ??
    createDailyQuotaTracker({
      limit: config.MODEL_DAILY_REQUEST_LIMIT ?? 0,
      now,
    });

  function elapsedSince(startedAt) {
    return Math.max(0, Math.round(performance.now() - startedAt));
  }

  function makeFallbackResult(reason, startedAt, extra = {}) {
    return {
      mode: 'fallback',
      provider: providerName,
      model: config.MODEL_NAME || null,
      assistantMessage: null,
      toolCalls: [],
      termination: 'fallback',
      fallbackReason: reason,
      usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
      providerRequests: 0,
      elapsedMs: elapsedSince(startedAt),
      ...extra,
    };
  }

  async function complete({
    messages,
    tools = [],
    timeout,
    temperature = 0,
  } = {}) {
    const startedAt = performance.now();
    let requestCount = 0;
    const fallback = (reason, extra = {}) =>
      makeFallbackResult(reason, startedAt, {
        providerRequests: requestCount,
        ...extra,
      });

    if (!Array.isArray(messages) || messages.length === 0) {
      throw new TypeError('messages must be a non-empty array');
    }
    if (!Array.isArray(tools)) {
      throw new TypeError('tools must be an array');
    }

    if (configuredMode === 'rules') {
      return fallback(MODEL_FALLBACK_REASONS.RULES_MODE);
    }
    if (endpointError) {
      return fallback(MODEL_FALLBACK_REASONS.ENDPOINT_NOT_ALLOWED);
    }
    if (
      typeof config.MODEL_NAME !== 'string' ||
      config.MODEL_NAME.trim() === '' ||
      typeof config.MODEL_API_KEY !== 'string' ||
      config.MODEL_API_KEY.trim() === ''
    ) {
      return fallback(MODEL_FALLBACK_REASONS.NOT_CONFIGURED);
    }
    if (typeof fetchImpl !== 'function') {
      return fallback(MODEL_FALLBACK_REASONS.NETWORK_ERROR);
    }

    const requestedTimeout =
      Number.isFinite(timeout) && timeout > 0
        ? Math.min(Math.round(timeout), defaultTimeoutMs)
        : defaultTimeoutMs;
    const deadline = Date.now() + requestedTimeout;

    const safeTemperature =
      typeof temperature === 'number' &&
      Number.isFinite(temperature) &&
      temperature >= 0 &&
      temperature <= 2
        ? temperature
        : 0;

    // `tools` is already OpenAI function tool shape from the agent bridge.
    const openAiTools = tools.filter(isPlainObject);
    const requestBody = {
      model: config.MODEL_NAME,
      messages,
      temperature: safeTemperature,
      max_tokens: MAX_COMPLETION_TOKENS,
      ...(endpoint.provider === 'groq' && /^openai\/gpt-oss-/.test(config.MODEL_NAME) ? { reasoning_effort: 'low' } : {}),
      ...(openAiTools.length > 0
        ? { tools: openAiTools, tool_choice: 'auto' }
        : {}),
    };

    const firstReservation = tracker.tryConsume(endpoint.provider);
    if (!firstReservation.allowed) {
      return fallback(MODEL_FALLBACK_REASONS.QUOTA_EXCEEDED);
    }

    async function performRequest() {
      const remainingMs = deadline - Date.now();
      if (remainingMs <= 0) {
        return { timedOut: true };
      }
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), remainingMs);
      requestCount += 1;
      try {
        const response = await fetchImpl(endpoint.endpoint, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${config.MODEL_API_KEY}`,
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          body: JSON.stringify(requestBody),
          signal: controller.signal,
        });
        // Keep the timeout active while reading the body so a provider that
        // stalls after headers cannot hold the turn open indefinitely.
        let text;
        try {
          text = await response.text();
        } catch (err) {
          if (controller.signal.aborted || err?.name === 'AbortError') {
            return { timedOut: true };
          }
          return { protocolError: true };
        }
        return {
          status: response.status,
          ok: response.ok === true,
          headers: response.headers,
          text: typeof text === 'string' ? text : '',
          timedOut: controller.signal.aborted,
        };
      } catch (err) {
        if (controller.signal.aborted || err?.name === 'AbortError') {
          return { timedOut: true };
        }
        return { networkError: err };
      } finally {
        clearTimeout(timer);
      }
    }

    function failedAttemptResult(failure) {
      if (failure.networkError) {
        return fallback(MODEL_FALLBACK_REASONS.NETWORK_ERROR);
      }
      if (failure.timedOut) {
        return fallback(MODEL_FALLBACK_REASONS.TIMEOUT);
      }
      if (failure.protocolError) {
        return fallback(MODEL_FALLBACK_REASONS.PROTOCOL_ERROR);
      }
      return null;
    }

    let attempt = await performRequest();
    let retriedRateLimit = false;

    const firstFailure = failedAttemptResult(attempt);
    if (firstFailure) return firstFailure;

    if (attempt.status === 429) {
      const retryAfterMs = parseRetryAfterMs(
        attempt.headers?.get?.('retry-after'),
        now()
      );
      const remainingMs = deadline - Date.now();
      if (
        retryAfterMs !== null &&
        retryAfterMs >= 0 &&
        retryAfterMs <= MAX_RETRY_WAIT_MS &&
        retryAfterMs <= remainingMs - 100
      ) {
        const retryReservation = tracker.tryConsume(endpoint.provider);
        if (!retryReservation.allowed) {
          return fallback(MODEL_FALLBACK_REASONS.QUOTA_EXCEEDED);
        }
        retriedRateLimit = true;
        await sleep(retryAfterMs);
        attempt = await performRequest();
        const retryFailure = failedAttemptResult(attempt);
        if (retryFailure) return retryFailure;
      } else {
        return fallback(
          MODEL_FALLBACK_REASONS.RATE_LIMITED,
          retriedRateLimit ? { retried: true } : {}
        );
      }
    }

    if (attempt.status === 429) {
      return fallback(
        MODEL_FALLBACK_REASONS.RATE_LIMITED,
        { retried: retriedRateLimit }
      );
    }
    if (!attempt.ok) {
      return fallback(MODEL_FALLBACK_REASONS.HTTP_ERROR, {
        httpStatus: attempt.status,
      });
    }

    let data;
    try {
      data = JSON.parse(attempt.text);
    } catch {
      return fallback(MODEL_FALLBACK_REASONS.PROTOCOL_ERROR);
    }
    if (!isPlainObject(data)) {
      return fallback(MODEL_FALLBACK_REASONS.PROTOCOL_ERROR);
    }

    const choice = Array.isArray(data.choices) ? data.choices[0] : null;
    const message = choice?.message;
    if (!isPlainObject(message)) {
      return fallback(MODEL_FALLBACK_REASONS.PROTOCOL_ERROR);
    }
    if (message.role !== undefined && message.role !== 'assistant') {
      return fallback(MODEL_FALLBACK_REASONS.PROTOCOL_ERROR);
    }
    if (
      message.content !== undefined &&
      message.content !== null &&
      typeof message.content !== 'string'
    ) {
      return fallback(MODEL_FALLBACK_REASONS.PROTOCOL_ERROR);
    }

    let toolCalls;
    try {
      toolCalls = parseToolCalls(message.tool_calls);
    } catch {
      return fallback(MODEL_FALLBACK_REASONS.PROTOCOL_ERROR);
    }

    const content =
      typeof message.content === 'string' ? message.content : '';
    const normalizedToolCallsWire = toolCalls.map((toolCall) => ({
      id: toolCall.id,
      type: 'function',
      function: {
        name: toolCall.name,
        arguments: JSON.stringify(toolCall.args),
      },
    }));
    const finishReason =
      typeof choice?.finish_reason === 'string' ? choice.finish_reason : null;
    const termination =
      toolCalls.length > 0
        ? 'tool_calls'
        : finishReason === 'length'
          ? 'truncated'
          : finishReason === 'content_filter'
            ? 'filtered'
            : 'completed';
    const actualModel =
      typeof data.model === 'string' &&
      data.model.trim() !== '' &&
      data.model.length <= 128
        ? data.model
        : config.MODEL_NAME;

    return {
      mode: 'llm',
      provider: endpoint.provider,
      model: actualModel,
      assistantMessage: {
        role: 'assistant',
        content,
        ...(normalizedToolCallsWire.length > 0
          ? { tool_calls: normalizedToolCallsWire }
          : {}),
      },
      toolCalls,
      termination,
      finishReason,
      fallbackReason: null,
      usage: normalizeUsage(data.usage),
      providerRequests: requestCount,
      elapsedMs: elapsedSince(startedAt),
      quota: {
        date: utcDayKey(now()),
        count: tracker.get(endpoint.provider),
        remaining: tracker.remaining(endpoint.provider),
      },
      ...(retriedRateLimit ? { retried: true } : {}),
    };
  }

  return {
    mode: configuredMode,
    provider: providerName,
    endpoint: endpoint?.endpoint ?? null,
    complete,
    getQuotaSnapshot: () =>
      providerName ? tracker.snapshot([providerName]) : {},
  };
}
