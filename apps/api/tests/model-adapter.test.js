import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ALLOWED_MODEL_HOSTS,
  MODEL_FALLBACK_REASONS,
  createModelAdapter,
  parseRetryAfterMs,
  resolveModelEndpoint,
} from '../src/model/openai-compatible.js';
import { createDailyQuotaTracker, utcDayKey } from '../src/model/quota.js';
import { loadConfig } from '../src/config/env.js';

const baseConfig = (overrides = {}) => ({
  MODEL_MODE: 'llm',
  MODEL_BASE_URL: 'https://api.groq.com/openai/v1',
  MODEL_NAME: 'test/free-tool-model',
  MODEL_API_KEY: 'test-secret-key',
  MODEL_DAILY_REQUEST_LIMIT: 10,
  MODEL_TIMEOUT_MS: 2000,
  MODEL_FALLBACK_MODE: 'rules',
  ...overrides,
});

function jsonResponse(body, { status = 200, headers = {} } = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers(headers),
    async json() {
      return body;
    },
    async text() {
      return typeof body === 'string' ? body : JSON.stringify(body);
    },
  };
}

function toolCallResponse({
  content = null,
  toolCalls = [],
  model = 'resolved/model',
  usage = { prompt_tokens: 10, completion_tokens: 4, total_tokens: 14 },
  finishReason = toolCalls.length > 0 ? 'tool_calls' : 'stop',
} = {}) {
  return jsonResponse({
    model,
    choices: [
      {
        finish_reason: finishReason,
        message: {
          role: 'assistant',
          content,
          ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}),
        },
      },
    ],
    usage,
  });
}

test('env config accepts free-provider settings and adds MODEL_TIMEOUT_MS default', () => {
  const baseEnv = {
    DATABASE_URL: 'postgresql://user:pw@localhost:5432/twiggy_test',
    MODEL_MODE: 'llm',
    MODEL_BASE_URL: 'https://api.groq.com/openai/v1',
    MODEL_NAME: 'openai/gpt-oss-120b',
    MODEL_API_KEY: 'fake',
    MODEL_DAILY_REQUEST_LIMIT: '100',
    MODEL_FALLBACK_MODE: 'rules',
  };
  const config = loadConfig(baseEnv);
  assert.equal(config.MODEL_TIMEOUT_MS, 8000);
  assert.equal(config.MODEL_FALLBACK_MODE, 'rules');

  const custom = loadConfig({ ...baseEnv, MODEL_TIMEOUT_MS: '9000' });
  assert.equal(custom.MODEL_TIMEOUT_MS, 9000);

  assert.throws(() => loadConfig({ ...baseEnv, MODEL_TIMEOUT_MS: '10' }));
  assert.throws(() => loadConfig({ ...baseEnv, MODEL_FALLBACK_MODE: 'llm' }));
  assert.throws(() =>
    loadConfig({ ...baseEnv, MODEL_BASE_URL: 'https://evil.example/v1' })
  );
  assert.throws(() =>
    loadConfig({ ...baseEnv, MODEL_BASE_URL: 'http://api.groq.com/openai/v1' })
  );
  assert.throws(() =>
    loadConfig({
      ...baseEnv,
      MODEL_BASE_URL: 'https://api.groq.com/openai/v1/chat/completions',
    })
  );
  assert.equal(
    loadConfig({
      ...baseEnv,
      MODEL_BASE_URL: 'https://openrouter.ai/api/v1',
    }).MODEL_BASE_URL,
    'https://openrouter.ai/api/v1'
  );
});

test('endpoint allowlist accepts supported free providers and local trusted HTTP only', () => {
  assert.deepEqual(Object.keys(ALLOWED_MODEL_HOSTS).sort(), [
    'api.groq.com',
    'openrouter.ai',
  ]);

  const groq = resolveModelEndpoint('https://api.groq.com/openai/v1/');
  assert.equal(groq.provider, 'groq');
  assert.equal(groq.endpoint, 'https://api.groq.com/openai/v1/chat/completions');

  const openRouter = resolveModelEndpoint('https://openrouter.ai/api/v1');
  assert.equal(openRouter.provider, 'openrouter');
  assert.equal(openRouter.endpoint, 'https://openrouter.ai/api/v1/chat/completions');

  const local = resolveModelEndpoint('http://127.0.0.1:11434/v1');
  assert.equal(local.provider, 'local');

  for (const bad of [
    '',
    'not-a-url',
    'http://api.groq.com/openai/v1',
    'https://api.openai.com/v1',
    'https://user:pass@api.groq.com/openai/v1',
    'https://api.groq.com/openai/v1/chat/completions',
    'https://api.groq.com/openai/v1?x=1',
    'http://example.com/v1',
  ]) {
    assert.throws(() => resolveModelEndpoint(bad), bad);
  }
});

test('MODEL_MODE=rules makes no provider call and labels fallback', async () => {
  let fetchCalls = 0;
  const adapter = createModelAdapter({
    config: baseConfig({ MODEL_MODE: 'rules' }),
    fetch: async () => {
      fetchCalls += 1;
      throw new Error('should not be called');
    },
  });

  const result = await adapter.complete({
    messages: [{ role: 'user', content: 'spicy paneer under 300' }],
    tools: [],
  });

  assert.equal(fetchCalls, 0);
  assert.equal(result.mode, 'fallback');
  assert.equal(result.termination, 'fallback');
  assert.equal(result.fallbackReason, MODEL_FALLBACK_REASONS.RULES_MODE);
  assert.deepEqual(result.toolCalls, []);
  assert.equal(result.assistantMessage, null);
  assert.deepEqual(result.usage, {
    promptTokens: 0,
    completionTokens: 0,
    totalTokens: 0,
  });
});

test('missing key or disallowed endpoint falls back without calling provider', async () => {
  let fetchCalls = 0;
  const fetch = async () => {
    fetchCalls += 1;
    throw new Error('unexpected');
  };

  const missingKey = createModelAdapter({
    config: baseConfig({ MODEL_API_KEY: '' }),
    fetch,
  });
  const keyResult = await missingKey.complete({
    messages: [{ role: 'user', content: 'hi' }],
  });
  assert.equal(keyResult.fallbackReason, MODEL_FALLBACK_REASONS.NOT_CONFIGURED);

  const badBase = createModelAdapter({
    config: baseConfig({ MODEL_BASE_URL: 'https://evil.example/v1' }),
    fetch,
  });
  const endpointResult = await badBase.complete({
    messages: [{ role: 'user', content: 'hi' }],
  });
  assert.equal(
    endpointResult.fallbackReason,
    MODEL_FALLBACK_REASONS.ENDPOINT_NOT_ALLOWED
  );
  assert.equal(endpointResult.endpoint, undefined);
  assert.equal(fetchCalls, 0);

  // The api key must never appear in the serialized fallback result.
  assert.equal(JSON.stringify(keyResult).includes('test-secret-key'), false);
});

test('complete parses OpenAI-compatible tool calls and usage without executing tools', async () => {
  const requests = [];
  const adapter = createModelAdapter({
    config: baseConfig(),
    fetch: async (url, init) => {
      requests.push({ url, init, body: JSON.parse(init.body) });
      return toolCallResponse({
        content: '',
        toolCalls: [
          {
            id: 'call_abc',
            type: 'function',
            function: {
              name: 'search_restaurants',
              arguments: JSON.stringify({ query: 'paneer', max_total: 300 }),
            },
          },
        ],
        usage: { prompt_tokens: 21, completion_tokens: 9, total_tokens: 30 },
      });
    },
  });

  const tools = [
    {
      type: 'function',
      function: {
        name: 'search_restaurants',
        description: 'Search',
        parameters: { type: 'object', properties: {} },
      },
    },
  ];
  const result = await adapter.complete({
    messages: [{ role: 'user', content: 'spicy paneer under 300' }],
    tools,
    temperature: 0.2,
    timeout: 1500,
  });

  assert.equal(requests.length, 1);
  assert.equal(
    requests[0].url,
    'https://api.groq.com/openai/v1/chat/completions'
  );
  assert.equal(requests[0].init.method, 'POST');
  assert.equal(
    requests[0].init.headers.Authorization,
    'Bearer test-secret-key'
  );
  assert.equal(requests[0].body.model, 'test/free-tool-model');
  assert.deepEqual(requests[0].body.tools, tools);
  assert.equal(requests[0].body.tool_choice, 'auto');
  assert.equal(requests[0].body.temperature, 0.2);

  assert.equal(result.mode, 'llm');
  assert.equal(result.provider, 'groq');
  assert.equal(result.model, 'resolved/model');
  assert.equal(result.termination, 'tool_calls');
  assert.equal(result.fallbackReason, null);
  assert.deepEqual(result.toolCalls, [
    {
      id: 'call_abc',
      name: 'search_restaurants',
      args: { query: 'paneer', max_total: 300 },
    },
  ]);
  assert.equal(result.assistantMessage.role, 'assistant');
  assert.equal(result.assistantMessage.tool_calls[0].id, 'call_abc');
  assert.deepEqual(result.usage, {
    promptTokens: 21,
    completionTokens: 9,
    totalTokens: 30,
  });
  assert.equal(typeof result.elapsedMs, 'number');
  assert.equal(JSON.stringify(result).includes('test-secret-key'), false);
});

test('malformed provider protocol shapes fall back safely with no tool calls', async () => {
  const cases = [
    async () =>
      jsonResponse({
        choices: [
          {
            message: {
              role: 'assistant',
              tool_calls: [
                {
                  id: 'call_1',
                  type: 'function',
                  function: { name: 'search_restaurants', arguments: '{bad' },
                },
              ],
            },
          },
        ],
      }),
    async () =>
      jsonResponse({
        choices: [
          {
            message: {
              role: 'assistant',
              tool_calls: [
                {
                  id: 'call_1',
                  type: 'function',
                  function: { name: 'search_restaurants', arguments: '[]' },
                },
              ],
            },
          },
        ],
      }),
    async () => jsonResponse({ choices: [] }),
    async () => ({
      ok: true,
      status: 200,
      headers: new Headers(),
      async json() {
        throw new Error('invalid json');
      },
      async text() {
        return 'not json';
      },
    }),
  ];

  for (const makeResponse of cases) {
    const adapter = createModelAdapter({
      config: baseConfig(),
      fetch: async () => makeResponse(),
    });
    const result = await adapter.complete({
      messages: [{ role: 'user', content: 'hi' }],
    });
    assert.equal(result.mode, 'fallback');
    assert.equal(result.fallbackReason, MODEL_FALLBACK_REASONS.PROTOCOL_ERROR);
    assert.deepEqual(result.toolCalls, []);
    assert.equal(result.assistantMessage, null);
  }
});

test('429 honors a short Retry-After once and falls back for long waits', async () => {
  const sleeps = [];
  let calls = 0;
  const retryAdapter = createModelAdapter({
    config: baseConfig(),
    now: () => new Date('2026-12-24T10:00:00Z'),
    sleep: async (ms) => {
      sleeps.push(ms);
    },
    fetch: async () => {
      calls += 1;
      if (calls === 1) {
        return jsonResponse('rate limited', {
          status: 429,
          headers: { 'Retry-After': '1' },
        });
      }
      return toolCallResponse({ content: 'Grounded answer', toolCalls: [] });
    },
  });

  const retried = await retryAdapter.complete({
    messages: [{ role: 'user', content: 'hi' }],
  });
  assert.equal(calls, 2);
  assert.deepEqual(sleeps, [1000]);
  assert.equal(retried.mode, 'llm');
  assert.equal(retried.retried, true);
  assert.equal(retried.quota.count, 2);

  let longCalls = 0;
  const longSleeps = [];
  const longAdapter = createModelAdapter({
    config: baseConfig(),
    sleep: async (ms) => {
      longSleeps.push(ms);
    },
    fetch: async () => {
      longCalls += 1;
      return jsonResponse('rate limited', {
        status: 429,
        headers: { 'Retry-After': '30' },
      });
    },
  });
  const longResult = await longAdapter.complete({
    messages: [{ role: 'user', content: 'hi' }],
  });
  assert.equal(longCalls, 1);
  assert.deepEqual(longSleeps, []);
  assert.equal(longResult.mode, 'fallback');
  assert.equal(longResult.fallbackReason, MODEL_FALLBACK_REASONS.RATE_LIMITED);
  assert.equal(parseRetryAfterMs('2'), 2000);
  assert.equal(parseRetryAfterMs('garbage'), null);
});

test('timeout and network failures return labelled fallback results', async () => {
  const timeoutAdapter = createModelAdapter({
    config: baseConfig({ MODEL_TIMEOUT_MS: 100 }),
    fetch: async (url, init) =>
      new Promise((resolve, reject) => {
        init.signal.addEventListener('abort', () => {
          const err = new Error('aborted');
          err.name = 'AbortError';
          reject(err);
        });
      }),
  });
  const timedOut = await timeoutAdapter.complete({
    messages: [{ role: 'user', content: 'hi' }],
    timeout: 100,
  });
  assert.equal(timedOut.mode, 'fallback');
  assert.equal(timedOut.fallbackReason, MODEL_FALLBACK_REASONS.TIMEOUT);

  const networkAdapter = createModelAdapter({
    config: baseConfig(),
    fetch: async () => {
      throw new Error('socket closed');
    },
  });
  const network = await networkAdapter.complete({
    messages: [{ role: 'user', content: 'hi' }],
  });
  assert.equal(network.mode, 'fallback');
  assert.equal(network.fallbackReason, MODEL_FALLBACK_REASONS.NETWORK_ERROR);
});

test('daily quota enforces the configured limit per provider per UTC day', async () => {
  let current = new Date('2026-12-24T23:59:00Z');
  let fetchCalls = 0;
  const tracker = createDailyQuotaTracker({ limit: 1, now: () => current });
  const adapter = createModelAdapter({
    config: baseConfig({ MODEL_DAILY_REQUEST_LIMIT: 1 }),
    now: () => current,
    quotaTracker: tracker,
    fetch: async () => {
      fetchCalls += 1;
      return toolCallResponse({ content: 'ok', toolCalls: [] });
    },
  });

  const first = await adapter.complete({
    messages: [{ role: 'user', content: 'one' }],
  });
  assert.equal(first.mode, 'llm');
  assert.equal(fetchCalls, 1);

  const second = await adapter.complete({
    messages: [{ role: 'user', content: 'two' }],
  });
  assert.equal(second.mode, 'fallback');
  assert.equal(second.fallbackReason, MODEL_FALLBACK_REASONS.QUOTA_EXCEEDED);
  assert.equal(fetchCalls, 1);

  // Next UTC day has a fresh counter.
  current = new Date('2026-12-25T00:00:01Z');
  const third = await adapter.complete({
    messages: [{ role: 'user', content: 'three' }],
  });
  assert.equal(third.mode, 'llm');
  assert.equal(fetchCalls, 2);
  assert.equal(utcDayKey(current), '2026-12-25');
  assert.equal(tracker.get('groq'), 1);

  tracker.sync('groq', 1);
  assert.equal(tracker.get('groq'), 1);
  tracker.sync('groq', 0);
  assert.equal(tracker.get('groq'), 1);
});
