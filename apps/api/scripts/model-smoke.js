import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const apiDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
dotenv.config({ path: path.join(apiDir, '.env') });

const { loadConfig } = await import('../src/config/env.js');
const { createModelAdapter } = await import('../src/model/openai-compatible.js');

const config = loadConfig(process.env);

if (
  config.MODEL_MODE !== 'llm' ||
  !config.MODEL_API_KEY ||
  !config.MODEL_NAME ||
  !config.MODEL_BASE_URL ||
  config.MODEL_DAILY_REQUEST_LIMIT < 1
) {
  console.log(
    'SKIP real model smoke: MODEL_MODE is not llm or provider config/key/limit is missing.'
  );
  process.exit(0);
}

const requestedCount = Number.parseInt(
  process.env.MODEL_SMOKE_REQUESTS ?? '1',
  10
);
const count = Number.isInteger(requestedCount)
  ? Math.min(5, Math.max(1, requestedCount))
  : 1;

const tools = [
  {
    type: 'function',
    function: {
      name: 'search_restaurants',
      description: 'Search eligible dishes and restaurants.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          query: { type: 'string' },
          max_total: { type: 'integer' },
          min_spice: { type: 'integer' },
          max_eta: { type: 'integer' },
          cuisine: { type: 'string' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_menu',
      description: 'Get the eligible menu for one restaurant id.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: { restaurant_id: { type: 'string' } },
        required: ['restaurant_id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'add_to_cart',
      description: 'Add or set a dish quantity in the cart.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          dish_id: { type: 'string' },
          quantity: { type: 'integer' },
          operation: { type: 'string', enum: ['add', 'set', 'remove', 'replace', 'clear'] },
        },
        required: ['dish_id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'view_cart',
      description: 'View the current cart.',
      parameters: { type: 'object', additionalProperties: false, properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'track_order',
      description: 'Track one owned order by UUID.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: { order_id: { type: 'string' } },
        required: ['order_id'],
      },
    },
  },
];

const scenarios = [
  {
    text: 'Find spicy paneer under 300 rupees. Call search_restaurants with query paneer, max_total 300, and min_spice at least 1.',
    check: (call) =>
      call.name === 'search_restaurants' &&
      typeof call.args.query === 'string' &&
      call.args.query.toLowerCase().includes('paneer') &&
      call.args.max_total === 300,
  },
  {
    text: 'Show me the menu for restaurant R001.',
    check: (call) =>
      call.name === 'get_menu' && call.args.restaurant_id === 'R001',
  },
  {
    text: 'Add two plates of dish D0001 to my cart.',
    check: (call) =>
      call.name === 'add_to_cart' &&
      call.args.dish_id === 'D0001' &&
      call.args.quantity === 2,
  },
  {
    text: 'What is currently in my cart?',
    check: (call) => call.name === 'view_cart',
  },
  {
    text: 'Track order 11111111-1111-4111-8111-111111111111.',
    check: (call) =>
      call.name === 'track_order' &&
      call.args.order_id === '11111111-1111-4111-8111-111111111111',
  },
];

const adapter = createModelAdapter({ config });
console.log(
  `Real model smoke: provider=${adapter.provider} model=${config.MODEL_NAME} requests=${count}`
);

let passed = 0;
for (let index = 0; index < count; index += 1) {
  const scenario = scenarios[index];
  const result = await adapter.complete({
    messages: [
      {
        role: 'system',
        content:
          'You are a tool-calling smoke test. Use exactly one listed tool and do not claim any action was executed.',
      },
      { role: 'user', content: scenario.text },
    ],
    tools,
    timeout: config.MODEL_TIMEOUT_MS,
    temperature: 0,
  });

  const call = result.toolCalls?.[0] ?? null;
  const ok =
    result.mode === 'llm' &&
    call != null &&
    scenario.check(call);
  if (ok) passed += 1;
  console.log(
    JSON.stringify({
      index: index + 1,
      ok,
      mode: result.mode,
      provider: result.provider,
      model: result.model,
      termination: result.termination,
      fallback_reason: result.fallbackReason,
      tool_call: call
        ? { name: call.name, args: call.args }
        : null,
      usage: result.usage,
      elapsed_ms: result.elapsedMs,
      quota: result.quota ?? null,
    })
  );
}

console.log(`Real model smoke: ${passed}/${count} scenarios returned the expected tool call.`);
process.exit(passed === count ? 0 : 1);
