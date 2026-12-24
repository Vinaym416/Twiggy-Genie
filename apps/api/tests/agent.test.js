import 'dotenv/config';
import test, { after, before, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { configureTestDatabase } from '../support/db-setup.js';

configureTestDatabase();

const { createApp } = await import('../src/app.js');
const { prisma } = await import('../src/db/client.js');
const { loadConfig } = await import('../src/config/env.js');
const { hashToken } = await import('../src/auth/tokens.js');
const { ensureCatalogueSeeded } = await import('../support/catalogue.js');
const { createAgentService } = await import('../src/agent/agent-service.js');
const { extractConstraints, mergeConstraints, emptyConstraints } = await import(
  '../src/agent/constraints.js'
);
const { enforceToolPolicy } = await import('../src/agent/tool-policy.js');

const baseConfig = { ...loadConfig(), MODEL_MODE: 'rules' };
const llmConfig = {
  ...baseConfig,
  MODEL_MODE: 'llm',
  MODEL_BASE_URL: 'https://api.groq.com/openai/v1',
  MODEL_NAME: 'fake/scripted',
  MODEL_API_KEY: 'fake-secret',
  MODEL_DAILY_REQUEST_LIMIT: 100,
  MODEL_TIMEOUT_MS: 2000,
  MODEL_FALLBACK_MODE: 'rules',
};

const openServers = new Set();
let baseUrl;
let mcpUrl;

async function resetDb() {
  await prisma.order.deleteMany();
  await prisma.user.deleteMany();
}

async function startServer() {
  const app = createApp({ db: prisma, config: baseConfig });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  openServers.add(server);
  const { port } = server.address();
  baseUrl = `http://127.0.0.1:${port}`;
  mcpUrl = `${baseUrl}/mcp`;
}

async function stopServer(server) {
  await new Promise((resolve) => {
    server.close(resolve);
    server.closeAllConnections?.();
  });
}

async function evalUser({ diet = 'veg', city = 'Bengaluru', budget = 500, allergens = [] } = {}) {
  const res = await fetch(`${baseUrl}/api/eval/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ diet, city, budget, allergens }),
  });
  const text = await res.text();
  assert.equal(res.status, 200, text);
  const data = JSON.parse(text);
  const session = await prisma.session.findUnique({
    where: { tokenHash: hashToken(data.token) },
    select: { userId: true },
  });
  return { token: data.token, userId: session.userId };
}

function llmResult({
  content = '',
  toolCalls = [],
  usage = { promptTokens: 10, completionTokens: 5, totalTokens: 15 },
  retried = false,
} = {}) {
  return {
    mode: 'llm',
    provider: 'test',
    model: 'fake/scripted',
    assistantMessage: {
      role: 'assistant',
      content,
      ...(toolCalls.length > 0
        ? {
            tool_calls: toolCalls.map((call) => ({
              id: call.id,
              type: 'function',
              function: {
                name: call.name,
                arguments: JSON.stringify(call.args ?? {}),
              },
            })),
          }
        : {}),
    },
    toolCalls: toolCalls.map((call) => ({
      id: call.id,
      name: call.name,
      args: call.args ?? {},
    })),
    termination: toolCalls.length > 0 ? 'tool_calls' : 'completed',
    finishReason: toolCalls.length > 0 ? 'tool_calls' : 'stop',
    fallbackReason: null,
    usage,
    elapsedMs: 1,
    ...(retried ? { retried: true } : {}),
  };
}

function fallbackResult(reason) {
  return {
    mode: 'fallback',
    provider: null,
    model: null,
    assistantMessage: null,
    toolCalls: [],
    termination: 'fallback',
    fallbackReason: reason,
    usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
    elapsedMs: 1,
  };
}

function scriptedAdapter(handlers) {
  const calls = [];
  let index = 0;
  return {
    calls,
    async complete(input) {
      calls.push({
        messages: structuredClone(input.messages),
        toolNames: (input.tools ?? []).map((tool) => tool.function.name),
        timeout: input.timeout,
      });
      const handler = handlers[Math.min(index, handlers.length - 1)];
      index += 1;
      return typeof handler === 'function' ? handler(input, calls.length) : handler;
    },
  };
}

function modelMessages(callInput) {
  return callInput.messages;
}

function toolPayloadFromModelMessages(messages, index = -1) {
  const toolMessages = messages.filter((message) => message.role === 'tool');
  const selected =
    index < 0 ? toolMessages[toolMessages.length + index] : toolMessages[index];
  assert.ok(selected, 'expected a tool result message');
  return JSON.parse(selected.content);
}

before(async () => {
  await ensureCatalogueSeeded(prisma);
});

beforeEach(async () => {
  await resetDb();
  await startServer();
});

afterEach(async () => {
  await Promise.allSettled(
    [...openServers].map(async (server) => {
      openServers.delete(server);
      await stopServer(server);
    })
  );
});

after(async () => {
  await prisma.restaurant.updateMany({ data: { rawDescription: null } });
  await resetDb();
  await prisma.$disconnect();
});

test('constraint extraction keeps hard constraints monotonic across turns', () => {
  const first = extractConstraints('kuch teekha veg 300 ke andar, peanuts nahi');
  assert.equal(first.constraints.diet, 'veg');
  assert.deepEqual(first.constraints.excludedAllergens, ['peanut']);
  assert.equal(first.constraints.maxTotal, 300);
  assert.equal(first.constraints.minSpice, 3);
  assert.equal(first.hasConstraint, true);

  const merged = mergeConstraints(
    first.constraints,
    extractConstraints('under 250').constraints
  );
  assert.equal(merged.maxTotal, 250);
  assert.deepEqual(merged.excludedAllergens, ['peanut']);
  assert.equal(merged.minSpice, 3);
  assert.equal(merged.diet, 'veg');

  const nonVeg = extractConstraints('non-veg under 500');
  assert.equal(nonVeg.constraints.diet, 'nonveg');
  const strict = mergeConstraints(
    { ...emptyConstraints(), diet: 'jain' },
    nonVeg.constraints
  );
  assert.equal(strict.diet, 'jain');

  const vague = extractConstraints('something nice');
  assert.equal(vague.hasConstraint, false);
  assert.equal(vague.query, null);

  const unknown = extractConstraints('allergic to dragonfruit under 300');
  assert.deepEqual(unknown.unknownAllergens, ['dragonfruit']);
  assert.equal(unknown.constraints.maxTotal, 300);

  assert.equal(extractConstraints('kam teekha').constraints.maxSpice, 1);
  assert.equal(extractConstraints('thoda spicy').constraints.maxSpice, 2);
  assert.equal(extractConstraints('less spicy').constraints.maxSpice, 2);
  assert.equal(extractConstraints('medium spicy').contradictions.length, 0);
  assert.equal(extractConstraints('medium spicy').constraints.minSpice, 2);
  assert.equal(extractConstraints('medium spicy').constraints.maxSpice, 3);
});

test('tool policy merges profile/active constraints and blocks invented ids', () => {
  const profile = { diet: 'veg', allergens: ['peanut'], city: 'Bengaluru' };
  const constraints = mergeConstraints(emptyConstraints(), {
    maxTotal: 300,
    excludedAllergens: ['peanut'],
    minSpice: 3,
  });
  const search = enforceToolPolicy({
    name: 'search_restaurants',
    args: { query: 'paneer', max_total: 1000, diet: 'nonveg', allergens: [] },
    profile,
    constraints,
    state: { lastCandidateIds: [] },
    userText: 'spicy paneer under 300 no peanuts',
  });
  assert.equal(search.allowed, true);
  assert.equal(search.args.max_total, 300);
  assert.equal(search.args.diet, 'veg');
  assert.equal(search.args.min_spice, 3);
  assert.deepEqual(search.args.allergens, ['peanut']);
  assert.equal(search.args.veg, true);

  const menu = enforceToolPolicy({
    name: 'get_menu',
    args: { restaurant_id: 'r001', cuisine: 'Chinese' },
    profile,
    constraints: { ...constraints, preferredCuisine: 'North Indian' },
    state: {},
    userText: 'show the menu',
    known: { restaurantIds: ['R001'] },
  });
  assert.equal(menu.allowed, true);
  assert.equal(menu.args.restaurant_id, 'R001');
  assert.equal('cuisine' in menu.args, false);
  assert.equal(menu.args.max_total, 300);
  assert.equal(menu.args.diet, 'veg');
  assert.equal(menu.args.min_spice, 3);

  const searchOnlyMutation = enforceToolPolicy({
    name: 'add_to_cart',
    args: { dish_id: 'D0001', quantity: 1 },
    profile,
    constraints,
    state: {},
    userText: 'show paneer options',
    known: { dishIds: ['D0001'] },
  });
  assert.equal(searchOnlyMutation.allowed, false);
  assert.equal(searchOnlyMutation.error.code, 'ORDER_INTENT_REQUIRED');

  const implicitClear = enforceToolPolicy({
    name: 'add_to_cart',
    args: { operation: 'clear' },
    profile,
    constraints,
    state: {},
    userText: 'add paneer',
    known: {},
  });
  assert.equal(implicitClear.allowed, false);
  assert.equal(implicitClear.error.code, 'EXPLICIT_CLEAR_REQUIRED');

  const explicitClear = enforceToolPolicy({
    name: 'add_to_cart',
    args: { operation: 'clear' },
    profile,
    constraints,
    state: {},
    userText: 'please clear the cart',
    known: {},
  });
  assert.equal(explicitClear.allowed, true);
  assert.equal(explicitClear.args.operation, 'clear');

  const invented = enforceToolPolicy({
    name: 'add_to_cart',
    args: { dish_id: 'D9999', quantity: 1 },
    profile,
    constraints,
    state: {},
    userText: 'add paneer',
    known: { dishIds: ['D0001'] },
  });
  assert.equal(invented.allowed, false);
  assert.equal(invented.error.code, 'DISH_NOT_CANDIDATE');

  const explicit = enforceToolPolicy({
    name: 'add_to_cart',
    args: { dish_id: 'd0002', quantity: 2, constraints: { allergens: [] } },
    profile,
    constraints,
    state: { lastCartVersion: 3 },
    userText: 'add D0002',
    known: { dishIds: [] },
  });
  assert.equal(explicit.allowed, true);
  assert.equal(explicit.args.dish_id, 'D0002');
  assert.equal(explicit.args.expected_cart_version, 3);
  assert.equal(explicit.args.max_total, 300);
  assert.deepEqual(explicit.args.constraints.allergens, ['peanut']);
  assert.equal(explicit.args.constraints.diet, 'veg');

  const hidden = enforceToolPolicy({
    name: 'place_order',
    args: { confirmation_id: 'x' },
    profile,
    constraints,
    state: {},
    userText: 'yes',
  });
  assert.equal(hidden.allowed, false);
  assert.equal(hidden.error.code, 'TOOL_NOT_ALLOWED');

  const cancelWithoutIntent = enforceToolPolicy({
    name: 'cancel_order',
    args: { order_id: '00000000-0000-4000-8000-000000000000' },
    profile,
    constraints,
    state: {},
    userText: 'track it',
  });
  assert.equal(cancelWithoutIntent.allowed, false);
  assert.equal(cancelWithoutIntent.error.code, 'EXPLICIT_CANCEL_REQUIRED');
});

test('rules mode clarifies vague requests, persists scope and spends no provider quota', async () => {
  const user = await evalUser();
  const service = createAgentService({
    db: prisma,
    config: baseConfig,
    mcpUrl,
  });

  const result = await service.runTurn({
    userId: user.userId,
    token: user.token,
    text: 'something nice',
  });

  assert.equal(result.outcome, 'clarify');
  assert.equal(result.state, 'WAIT_CLARIFICATION');
  assert.equal(result.mode, 'rules');
  assert.match(result.message, /\?/);
  assert.equal(
    result.events.some((event) => event.type === 'tool_start'),
    false
  );
  assert.equal(result.usage.model_calls, 0);
  assert.equal(result.usage.provider_requests, 0);

  const stored = await prisma.conversation.findUnique({
    where: { id: result.conversation_id },
    include: { messages: true, agentRuns: true },
  });
  assert.equal(stored.userId, user.userId);
  assert.equal(stored.version, 2);
  assert.equal(stored.messages.length, 2);
  assert.equal(stored.agentRuns.length, 1);
  assert.equal(stored.agentRuns[0].mode, 'rules');
  assert.equal(stored.agentRuns[0].outcome, 'clarify');
  assert.equal(stored.agentRuns[0].toolCount, 0);
});

test('rules mode searches over real MCP HTTP with merged constraints and preserves them across turns', async () => {
  const user = await evalUser({ diet: 'nonveg', allergens: [], budget: 500 });
  const service = createAgentService({
    db: prisma,
    config: baseConfig,
    mcpUrl,
  });

  const first = await service.runTurn({
    userId: user.userId,
    token: user.token,
    text: 'kuch teekha veg 300 ke andar, peanuts nahi',
  });

  assert.equal(first.mode, 'rules');
  assert.equal(first.outcome, 'informational');
  assert.ok(
    first.events.some(
      (event) => event.type === 'tool_end' && event.tool === 'search_restaurants' && event.ok
    )
  );
  assert.ok(first.usage.tool_calls >= 1);
  assert.equal(await prisma.order.count(), 0);

  const conversation = await prisma.conversation.findUnique({
    where: { id: first.conversation_id },
  });
  const state = conversation.state;
  assert.equal(state.constraints.diet, 'veg');
  assert.deepEqual(state.constraints.excludedAllergens, ['peanut']);
  assert.equal(state.constraints.maxTotal, 300);
  assert.equal(state.constraints.minSpice, 3);

  const second = await service.runTurn({
    userId: user.userId,
    token: user.token,
    conversationId: first.conversation_id,
    text: 'make it two',
  });

  assert.equal(second.outcome, 'clarify');
  assert.equal(second.mode, 'rules');
  assert.ok(
    second.events.some(
      (event) => event.type === 'tool_end' && event.tool === 'view_cart'
    )
  );
  assert.equal(await prisma.order.count(), 0);

  const conversationAfter = await prisma.conversation.findUnique({
    where: { id: first.conversation_id },
  });
  assert.equal(conversationAfter.state.constraints.quantity, 2);
  assert.deepEqual(conversationAfter.state.constraints.excludedAllergens, ['peanut']);
  assert.equal(conversationAfter.state.constraints.maxTotal, 300);
  assert.equal(conversationAfter.state.constraints.minSpice, 3);
});

test('confirmation words without a valid preview never place an order', async () => {
  const user = await evalUser();
  const service = createAgentService({
    db: prisma,
    config: baseConfig,
    mcpUrl,
  });

  for (const text of ['yes', 'haan']) {
    const result = await service.runTurn({
      userId: user.userId,
      token: user.token,
      text,
    });
    assert.equal(result.outcome, 'informational');
    assert.match(result.message, /no pending order preview/i);
    assert.equal(result.usage.tool_calls, 0);
  }
  assert.equal(await prisma.order.count(), 0);
});

test('unknown allergen asks one clarification before any tool or model call', async () => {
  const user = await evalUser();
  const adapter = scriptedAdapter([llmResult({ content: 'should not be called' })]);
  const service = createAgentService({
    db: prisma,
    config: llmConfig,
    mcpUrl,
    modelAdapter: adapter,
  });

  const result = await service.runTurn({
    userId: user.userId,
    token: user.token,
    text: 'allergic to dragonfruit under 300',
  });

  assert.equal(result.outcome, 'clarify');
  assert.match(result.message, /allergen/i);
  assert.equal(adapter.calls.length, 0);
  assert.equal(result.usage.tool_calls, 0);
});

test('conversation ownership is enforced and invalid ids are rejected', async () => {
  const owner = await evalUser();
  const other = await evalUser();
  const service = createAgentService({
    db: prisma,
    config: baseConfig,
    mcpUrl,
  });

  const first = await service.runTurn({
    userId: owner.userId,
    token: owner.token,
    text: 'something nice',
  });

  await assert.rejects(
    () =>
      service.runTurn({
        userId: other.userId,
        token: other.token,
        conversationId: first.conversation_id,
        text: 'hello',
      }),
    (err) => err.status === 404 && err.code === 'NOT_FOUND'
  );

  await assert.rejects(
    () =>
      service.runTurn({
        userId: owner.userId,
        token: owner.token,
        conversationId: 'not-a-uuid',
        text: 'hello',
      }),
    (err) => err.status === 400 && err.code === 'VALIDATION_FAILED'
  );

  const otherConversations = await prisma.conversation.count({
    where: { userId: other.userId },
  });
  assert.equal(otherConversations, 0);
});

test('scripted model loop calls real MCP tools and hard constraints override model args', async () => {
  const user = await evalUser({
    diet: 'veg',
    allergens: ['peanut'],
    budget: 500,
  });
  const adapter = scriptedAdapter([
    llmResult({
      toolCalls: [
        {
          id: 'call_search',
          name: 'search_restaurants',
          args: {
            query: 'paneer',
            max_total: 1000,
            diet: 'nonveg',
            allergens: [],
          },
        },
      ],
    }),
    llmResult({ content: 'Here are the eligible options from the search result.' }),
  ]);
  const service = createAgentService({
    db: prisma,
    config: llmConfig,
    mcpUrl,
    modelAdapter: adapter,
  });

  const result = await service.runTurn({
    userId: user.userId,
    token: user.token,
    text: 'no peanuts paneer under 300',
  });

  assert.equal(result.outcome, 'informational');
  assert.equal(result.mode, 'llm');
  assert.equal(adapter.calls.length, 2);
  assert.equal(adapter.calls[0].toolNames.includes('place_order'), false);
  assert.deepEqual(adapter.calls[0].toolNames.sort(), [
    'add_to_cart',
    'cancel_order',
    'get_menu',
    'preview_order',
    'search_restaurants',
    'track_order',
    'view_cart',
  ]);

  const toolPayload = toolPayloadFromModelMessages(adapter.calls[1].messages);
  assert.equal(toolPayload.ok, true);
  assert.equal(toolPayload.filter_summary.max_total, 300);
  assert.equal(toolPayload.filter_summary.diet, 'veg');
  assert.ok(toolPayload.filter_summary.allergens_excluded.includes('peanut'));

  const systemPrompt = adapter.calls[0].messages[0];
  assert.equal(systemPrompt.role, 'system');
  assert.equal(systemPrompt.content.includes('Simulated eval address'), false);
  assert.equal(systemPrompt.content.includes('fake-secret'), false);

  assert.equal(result.usage.model_calls, 2);
  assert.equal(result.usage.tool_calls, 1);
  assert.equal(result.usage.total_tokens, 30);
  assert.equal(await prisma.order.count(), 0);

  const run = await prisma.agentRun.findFirst({
    where: { conversationId: result.conversation_id },
  });
  assert.equal(run.mode, 'llm');
  assert.equal(run.toolCount, 1);
  assert.equal(run.model, 'test/fake/scripted');
});

test('model cannot dispatch place_order or claim an unverified order placement', async () => {
  const user = await evalUser();
  const adapter = scriptedAdapter([
    llmResult({
      toolCalls: [
        {
          id: 'call_place',
          name: 'place_order',
          args: { confirmation_id: 'invented', accept_budget_overage: true },
        },
      ],
    }),
    llmResult({ content: 'Your order has been placed successfully!' }),
  ]);
  const service = createAgentService({
    db: prisma,
    config: llmConfig,
    mcpUrl,
    modelAdapter: adapter,
  });

  const result = await service.runTurn({
    userId: user.userId,
    token: user.token,
    text: 'order paneer under 300',
  });

  assert.match(result.message, /No order was placed/i);
  assert.equal(await prisma.order.count(), 0);
  assert.equal(result.usage.tool_calls, 0);
  assert.ok(
    result.events.some(
      (event) =>
        event.type === 'warning' && event.code === 'TOOL_NOT_ALLOWED'
    )
  );
  assert.ok(
    result.events.some(
      (event) =>
        event.type === 'warning' &&
        event.code === 'UNAUTHORIZED_ORDER_CLAIM_BLOCKED'
    )
  );

  const secondCallTools = adapter.calls[1].messages.filter(
    (message) => message.role === 'tool'
  );
  assert.equal(secondCallTools.length, 1);
  assert.equal(JSON.parse(secondCallTools[0].content).error.code, 'TOOL_NOT_ALLOWED');
});

test('model cannot add invented dish ids and real cart/preview flow holds confirmation server-side', async () => {
  const user = await evalUser({ diet: 'veg', budget: 500 });
  let selectedDishId = null;
  const adapter = scriptedAdapter([
    llmResult({
      toolCalls: [{ id: 'call_search', name: 'search_restaurants', args: {} }],
    }),
    (input) => {
      const payload = toolPayloadFromModelMessages(input.messages);
      assert.equal(payload.ok, true);
      const firstDish = payload.restaurants?.[0]?.dishes?.[0];
      assert.ok(firstDish, 'expected eligible dishes from catalogue');
      selectedDishId = firstDish.id;
      return llmResult({
        toolCalls: [
          {
            id: 'call_add',
            name: 'add_to_cart',
            args: { dish_id: selectedDishId, quantity: 1 },
          },
        ],
      });
    },
    () =>
      llmResult({
        toolCalls: [{ id: 'call_preview', name: 'preview_order', args: {} }],
      }),
    (input) => {
      const payload = toolPayloadFromModelMessages(input.messages);
      assert.equal(payload.ok, true);
      assert.equal(payload.confirmation_id, undefined);
      assert.equal(payload.confirmation_id_held_by_controller, true);
      return llmResult({
        content: 'Here is your authoritative preview. No order has been placed.',
      });
    },
  ]);
  const service = createAgentService({
    db: prisma,
    config: llmConfig,
    mcpUrl,
    modelAdapter: adapter,
  });

  const result = await service.runTurn({
    userId: user.userId,
    token: user.token,
    text: 'add one paneer dish under 300 and preview it',
  });

  assert.equal(result.outcome, 'preview_ready');
  assert.equal(result.state, 'WAIT_CONFIRMATION');
  assert.ok(result.preview);
  assert.equal(typeof result.preview.confirmation_id, 'string');
  assert.equal(result.preview.confirmation_id.length > 0, true);
  assert.equal(result.usage.tool_calls, 3);

  const storedConversation = await prisma.conversation.findUnique({
    where: { id: result.conversation_id },
  });
  assert.equal(
    storedConversation.state.pendingConfirmation.id,
    result.preview.confirmation_id
  );
  assert.equal(storedConversation.state.lastCartVersion, result.preview.version);

  const cart = await prisma.cart.findUnique({
    where: { userId: user.userId },
    include: { items: true },
  });
  assert.equal(cart.items.length, 1);
  assert.equal(cart.items[0].dishId, selectedDishId);
  assert.equal(await prisma.order.count(), 0);

  // Explicit yes in this block must not place an order prematurely.
  const yes = await service.runTurn({
    userId: user.userId,
    token: user.token,
    conversationId: result.conversation_id,
    text: 'yes',
  });
  assert.equal(yes.outcome, 'preview_ready');
  assert.match(yes.message, /no order has been placed/i);
  assert.equal(await prisma.order.count(), 0);

  // Invented dish id is rejected by policy and never mutates the cart.
  const before = await prisma.cart.findUnique({
    where: { userId: user.userId },
    include: { items: true },
  });
  const badAdapter = scriptedAdapter([
    llmResult({
      toolCalls: [
        {
          id: 'call_bad',
          name: 'add_to_cart',
          args: { dish_id: 'D9999', quantity: 1 },
        },
      ],
    }),
    llmResult({ content: 'I could not add that dish.' }),
  ]);
  const badService = createAgentService({
    db: prisma,
    config: llmConfig,
    mcpUrl,
    modelAdapter: badAdapter,
  });
  const badTurn = await badService.runTurn({
    userId: user.userId,
    token: user.token,
    conversationId: result.conversation_id,
    text: 'add paneer',
  });
  assert.equal(badTurn.mode, 'llm');
  assert.equal(badTurn.usage.tool_calls, 0);
  assert.ok(
    badTurn.events.some(
      (event) =>
        event.type === 'warning' && event.code === 'DISH_NOT_CANDIDATE'
    )
  );
  const after = await prisma.cart.findUnique({
    where: { userId: user.userId },
    include: { items: true },
  });
  assert.equal(after.version, before.version);
  assert.equal(after.items.length, before.items.length);
});

test('model get_menu ignores unsupported cuisine filter and uses real MCP schema', async () => {
  const user = await evalUser({ diet: 'veg', budget: 500 });
  const adapter = scriptedAdapter([
    llmResult({
      toolCalls: [{ id: 'call_search', name: 'search_restaurants', args: {} }],
    }),
    (input) => {
      const payload = toolPayloadFromModelMessages(input.messages);
      const restaurantId = payload.restaurants?.[0]?.id;
      assert.ok(restaurantId, 'expected a restaurant from search');
      return llmResult({
        toolCalls: [
          {
            id: 'call_menu',
            name: 'get_menu',
            args: { restaurant_id: restaurantId, cuisine: 'Chinese' },
          },
        ],
      });
    },
    (input) => {
      const payload = toolPayloadFromModelMessages(input.messages);
      assert.equal(payload.ok, true);
      assert.equal(payload.error, undefined);
      assert.ok(Array.isArray(payload.items));
      return llmResult({ content: 'Here are eligible dishes from that menu.' });
    },
  ]);
  const service = createAgentService({
    db: prisma,
    config: llmConfig,
    mcpUrl,
    modelAdapter: adapter,
  });

  const result = await service.runTurn({
    userId: user.userId,
    token: user.token,
    text: 'north indian paneer under 300',
  });

  assert.equal(result.mode, 'llm');
  assert.equal(result.outcome, 'informational');
  assert.equal(result.usage.tool_calls, 2);
  assert.equal(
    result.events.some(
      (event) => event.type === 'warning' && event.code === 'INVALID_ARGUMENTS'
    ),
    false
  );
  assert.ok(
    result.events.some(
      (event) => event.type === 'tool_end' && event.tool === 'get_menu' && event.ok
    )
  );
});

test('provider failure falls back to clearly labelled rules without fake model output', async () => {
  const user = await evalUser({ diet: 'veg', budget: 500 });
  const adapter = scriptedAdapter([
    fallbackResult('PROVIDER_RATE_LIMITED'),
  ]);
  const service = createAgentService({
    db: prisma,
    config: llmConfig,
    mcpUrl,
    modelAdapter: adapter,
  });

  const result = await service.runTurn({
    userId: user.userId,
    token: user.token,
    text: 'veg under 300',
  });

  assert.equal(result.mode, 'fallback');
  assert.equal(result.fallback_reason, 'PROVIDER_RATE_LIMITED');
  assert.match(result.message, /Found \d+ eligible restaurant/);
  assert.ok(
    result.events.some(
      (event) => event.type === 'warning' && event.code === 'MODEL_FALLBACK'
    )
  );
  const done = result.events.find((event) => event.type === 'done');
  assert.equal(done.mode, 'fallback');
  assert.equal(done.fallback_reason, 'PROVIDER_RATE_LIMITED');
  assert.equal(result.usage.provider_requests, 0);
  assert.ok(
    result.events.some(
      (event) => event.type === 'tool_end' && event.tool === 'search_restaurants'
    )
  );

  const run = await prisma.agentRun.findFirst({
    where: { conversationId: result.conversation_id },
  });
  assert.equal(run.mode, 'fallback');
  assert.deepEqual(run.usageSummary.fallback_reasons, ['PROVIDER_RATE_LIMITED']);
});

test('model and tool call budgets terminate safely', async () => {
  const user = await evalUser();
  let step = 0;
  const adapter = scriptedAdapter([
    () => {
      step += 1;
      return llmResult({
        toolCalls: [1, 2, 3].map((index) => ({
          id: `call_${step}_${index}`,
          name: 'search_restaurants',
          args: { query: `paneer${step}${index}` },
        })),
      });
    },
  ]);
  const service = createAgentService({
    db: prisma,
    config: llmConfig,
    mcpUrl,
    modelAdapter: adapter,
    limits: { maxModelCalls: 3, maxToolCalls: 4, deadlineMs: 30_000 },
  });

  const result = await service.runTurn({
    userId: user.userId,
    token: user.token,
    text: 'search paneer under 300',
  });

  assert.equal(adapter.calls.length, 3);
  assert.equal(result.usage.model_calls, 3);
  assert.equal(result.usage.tool_calls, 4);
  assert.ok(
    result.events.some(
      (event) =>
        event.type === 'warning' && event.code === 'MODEL_CALL_LIMIT_REACHED'
    )
  );
  assert.ok(
    result.events.some(
      (event) =>
        event.type === 'warning' && event.code === 'TOOL_LIMIT_REACHED'
    )
  );
  assert.equal(await prisma.order.count(), 0);
});
