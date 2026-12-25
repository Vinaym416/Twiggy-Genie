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
const { createOrderEventsRouter } = await import('../src/chat/routes.js');
const { HttpError } = await import('../src/auth/errors.js');
const express = (await import('express')).default;

const T0_ISO = '2026-12-22T10:00:00.000Z';
const openServers = new Set();
let config;
let app;
let baseUrl;
let currentTime;

function resetClock() {
  currentTime = Date.parse(T0_ISO);
}

function advance(seconds) {
  currentTime += seconds * 1000;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function resetDb() {
  await prisma.order.deleteMany();
  await prisma.user.deleteMany();
}

async function startServer() {
  config = { ...loadConfig(), MODEL_MODE: 'rules' };
  app = createApp({
    db: prisma,
    config,
    now: () => new Date(currentTime),
    orderSse: { heartbeatMs: 40, pollMs: 20 },
  });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  openServers.add(server);
  const { port } = server.address();
  baseUrl = `http://127.0.0.1:${port}`;
  // The agent resolves MCP_INTERNAL_URL per turn so the ephemeral test port is
  // used without rebuilding the service.
  config.MCP_INTERNAL_URL = `${baseUrl}/mcp`;
  return server;
}

async function stopServer(server) {
  await new Promise((resolve) => {
    server.close(resolve);
    server.closeAllConnections?.();
  });
}

async function evalUser(overrides = {}) {
  const res = await fetch(`${baseUrl}/api/eval/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      diet: 'veg',
      city: 'Bengaluru',
      budget: 500,
      allergens: [],
      ...overrides,
    }),
  });
  const text = await res.text();
  assert.equal(res.status, 200, text);
  const data = JSON.parse(text);
  const session = await prisma.session.findUnique({
    where: { tokenHash: hashToken(data.token) },
    select: { userId: true },
  });
  return {
    token: data.token,
    userId: session.userId,
    headers: { Authorization: `Bearer ${data.token}` },
  };
}

function postChat(body, token) {
  return fetch(`${baseUrl}/api/chat`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
}

async function readNdjson(res) {
  const text = await res.text();
  assert.equal(text.endsWith('\n'), true, 'each NDJSON event ends with newline');
  return text
    .split('\n')
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line));
}

async function createOrder(user, dishId = 'D0001', quantity = 1) {
  const add = await fetch(`${baseUrl}/api/commerce/cart/items`, {
    method: 'POST',
    headers: { ...user.headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ dish_id: dishId, quantity }),
  });
  assert.equal(add.status, 200, await add.text());
  const preview = await fetch(`${baseUrl}/api/commerce/orders/preview`, {
    method: 'POST',
    headers: { ...user.headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  });
  const previewBody = await preview.json();
  assert.equal(preview.status, 200, JSON.stringify(previewBody));
  const place = await fetch(`${baseUrl}/api/commerce/orders/place`, {
    method: 'POST',
    headers: { ...user.headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ confirmation_id: previewBody.confirmation_id }),
  });
  const placeBody = await place.json();
  assert.equal(place.status, 200, JSON.stringify(placeBody));
  assert.equal(placeBody.stage, 'PLACED');
  return placeBody;
}

function createSseReader(response) {
  const events = [];
  const waiters = new Set();
  let done = false;
  const decoder = new TextDecoder();
  let buffer = '';

  const notify = () => {
    for (const waiter of [...waiters]) waiter();
  };

  (async () => {
    const reader = response.body.getReader();
    try {
      while (true) {
        const { done: streamDone, value } = await reader.read();
        if (streamDone) break;
        buffer += decoder.decode(value, { stream: true });
        let index;
        while ((index = buffer.indexOf('\n\n')) >= 0) {
          const raw = buffer.slice(0, index);
          buffer = buffer.slice(index + 2);
          let event = 'message';
          const dataLines = [];
          for (const line of raw.split(/\r?\n/)) {
            if (line.startsWith('event:')) event = line.slice(6).trim();
            else if (line.startsWith('data:')) {
              dataLines.push(line.slice(5).trim());
            }
          }
          if (dataLines.length > 0) {
            events.push({ event, data: JSON.parse(dataLines.join('\n')) });
            notify();
          }
        }
      }
    } catch {
      // Client-side cancellation closes the reader.
    } finally {
      done = true;
      notify();
    }
  })();

  async function waitFor(predicate, timeoutMs = 4000) {
    const deadline = Date.now() + timeoutMs;
    while (true) {
      const found = events.find(predicate);
      if (found) return found;
      if (done) throw new Error('SSE stream ended before expected event');
      const remaining = deadline - Date.now();
      if (remaining <= 0) throw new Error('Timed out waiting for SSE event');
      await new Promise((resolve, reject) => {
        const waiter = () => {
          clearTimeout(timer);
          waiters.delete(waiter);
          resolve();
        };
        const timer = setTimeout(() => {
          waiters.delete(waiter);
          reject(new Error('Timed out waiting for SSE event'));
        }, remaining);
        waiters.add(waiter);
      });
    }
  }

  async function waitForDone(timeoutMs = 4000) {
    const deadline = Date.now() + timeoutMs;
    while (!done) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        throw new Error('Timed out waiting for SSE stream end');
      }
      await new Promise((resolve, reject) => {
        const waiter = () => {
          clearTimeout(timer);
          waiters.delete(waiter);
          resolve();
        };
        const timer = setTimeout(() => {
          waiters.delete(waiter);
          reject(new Error('Timed out waiting for SSE stream end'));
        }, remaining);
        waiters.add(waiter);
      });
    }
  }

  return { events, waitFor, waitForDone };
}

before(async () => {
  await ensureCatalogueSeeded(prisma);
});

beforeEach(async () => {
  resetClock();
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
  await resetDb();
  await prisma.$disconnect();
});

test('POST /api/chat streams NDJSON preview and approval placement with zero model calls', async () => {
  const user = await evalUser({ budget: 500 });

  const previewRes = await postChat({ text: 'order D0001' }, user.token);
  assert.equal(previewRes.status, 200);
  assert.match(
    previewRes.headers.get('content-type') ?? '',
    /application\/x-ndjson/
  );
  const previewEvents = await readNdjson(previewRes);
  assert.ok(previewEvents.length >= 5);
  const previewTurnIds = new Set(previewEvents.map((event) => event.turn_id));
  assert.equal(previewTurnIds.size, 1);
  assert.match([...previewTurnIds][0], /^[0-9a-f-]{36}$/);
  for (const event of previewEvents) {
    assert.equal(typeof event.type, 'string');
    assert.equal(typeof event.timestamp, 'string');
    assert.equal(Number.isFinite(Date.parse(event.timestamp)), true);
    assert.equal('reasoning' in event, false);
    assert.equal('chain_of_thought' in event, false);
  }
  const start = previewEvents.find((event) => event.type === 'start');
  assert.ok(start);
  assert.equal(start.mode, 'rules');
  assert.equal(typeof start.conversation_id, 'string');
  const toolTypes = previewEvents
    .filter((event) => event.type === 'tool_start' || event.type === 'tool_end')
    .map((event) => `${event.type}:${event.tool}`);
  assert.ok(toolTypes.includes('tool_start:add_to_cart'));
  assert.ok(toolTypes.includes('tool_start:preview_order'));
  assert.ok(previewEvents.some((event) => event.type === 'cart'));
  const previewEvent = previewEvents.find((event) => event.type === 'preview');
  assert.ok(previewEvent);
  assert.equal(typeof previewEvent.preview.confirmation_id, 'string');
  assert.equal(typeof previewEvent.expires_at, 'string');
  assert.equal(previewEvent.preview.total, 343);
  const messageDelta = previewEvents.find(
    (event) => event.type === 'message_delta'
  );
  assert.ok(messageDelta);
  assert.equal(messageDelta.composed, true);
  assert.match(messageDelta.text, /Order preview \(not yet an order\)/);
  const previewDone = previewEvents.find((event) => event.type === 'done');
  assert.ok(previewDone);
  assert.equal(previewDone.outcome, 'preview_ready');
  assert.equal(previewDone.model_calls, 0);
  assert.equal(previewDone.provider_requests, 0);
  assert.equal(await prisma.order.count(), 0);

  const conversationId = start.conversation_id;
  const approvalId = previewEvent.preview.confirmation_id;
  const approvalRes = await postChat(
    { conversation_id: conversationId, text: 'yes', approval_id: approvalId },
    user.token
  );
  assert.equal(approvalRes.status, 200);
  const approvalEvents = await readNdjson(approvalRes);
  const approvalToolStart = approvalEvents.find(
    (event) =>
      event.type === 'tool_start' && event.tool === 'place_order'
  );
  assert.ok(approvalToolStart);
  assert.equal(approvalToolStart.action, 'Placing order');
  const approvalToolEnd = approvalEvents.find(
    (event) => event.type === 'tool_end' && event.tool === 'place_order'
  );
  assert.ok(approvalToolEnd);
  assert.equal(approvalToolEnd.ok, true);
  const orderEvent = approvalEvents.find((event) => event.type === 'order');
  assert.ok(orderEvent);
  assert.equal(orderEvent.status, 'PLACED');
  assert.equal(orderEvent.total, 343);
  assert.deepEqual(
    orderEvent.timeline.map((entry) => entry.status),
    [
      'PLACED',
      'ACCEPTED',
      'PREPARING',
      'OUT_FOR_DELIVERY',
      'DELIVERED',
    ]
  );
  assert.deepEqual(
    orderEvent.timeline
      .filter((entry) => entry.completed)
      .map((entry) => entry.status),
    ['PLACED']
  );
  assert.equal('address' in orderEvent, false);
  assert.equal('confirmation_id' in orderEvent, false);
  const placedText = approvalEvents.find(
    (event) => event.type === 'message_delta'
  );
  assert.match(placedText.text, /Order placed!/);
  assert.match(placedText.text, /cart has been cleared/i);
  assert.match(placedText.text, /order progress/i);
  assert.doesNotMatch(placedText.text, /OUT_FOR_DELIVERY/);
  const approvalDone = approvalEvents.find((event) => event.type === 'done');
  assert.equal(approvalDone.outcome, 'order_placed');
  assert.equal(approvalDone.model_calls, 0);
  assert.equal(approvalDone.provider_requests, 0);
  assert.equal(approvalEvents.some((event) => event.type === 'preview'), false);

  const orders = await prisma.order.findMany();
  assert.equal(orders.length, 1);
  assert.equal(orders[0].total, 343);
  const cart = await prisma.cart.findUnique({
    where: { userId: user.userId },
    include: { items: true },
  });
  assert.equal(cart.items.length, 0);

  const conversationRes = await fetch(
    `${baseUrl}/api/chat/conversations/${conversationId}`,
    { headers: user.headers }
  );
  assert.equal(conversationRes.status, 200);
  const conversationBody = await conversationRes.json();
  assert.equal(conversationBody.ok, true);
  assert.equal(conversationBody.conversation.id, conversationId);
  assert.equal(conversationBody.conversation.state, 'DONE');
  assert.equal(conversationBody.conversation.last_order_id, orders[0].id);
  assert.equal(conversationBody.conversation.pending_confirmation, null);
  assert.equal(conversationBody.messages.length, 4);
  assert.deepEqual(
    conversationBody.messages.map((message) => message.role),
    ['user', 'assistant', 'user', 'assistant']
  );
  const conversationJson = JSON.stringify(conversationBody);
  assert.equal(conversationJson.includes(approvalId), false);
  assert.equal(conversationJson.includes(user.token), false);

  const replayRes = await postChat(
    { conversation_id: conversationId, text: 'yes', approval_id: approvalId },
    user.token
  );
  const replayEvents = await readNdjson(replayRes);
  assert.equal(
    replayEvents.some(
      (event) => event.type === 'tool_start' && event.tool === 'place_order'
    ),
    false
  );
  assert.equal(
    replayEvents.some((event) => event.type === 'order'),
    false
  );
  assert.equal(await prisma.order.count(), 1);

  const other = await evalUser();
  const foreignRes = await fetch(
    `${baseUrl}/api/chat/conversations/${conversationId}`,
    { headers: other.headers }
  );
  assert.equal(foreignRes.status, 404);
  const foreignBody = await foreignRes.json();
  assert.equal(foreignBody.error.code, 'NOT_FOUND');
  const invalidRes = await fetch(
    `${baseUrl}/api/chat/conversations/not-a-uuid`,
    { headers: user.headers }
  );
  assert.equal(invalidRes.status, 400);
  assert.equal((await invalidRes.json()).error.code, 'VALIDATION_FAILED');
});

test('POST /api/chat validates auth and body before streaming and streams approval mismatch safely', async () => {
  const noAuth = await postChat({ text: 'hello' });
  assert.equal(noAuth.status, 401);
  assert.match(noAuth.headers.get('content-type') ?? '', /application\/json/);
  assert.equal((await noAuth.json()).error.code, 'UNAUTHENTICATED');

  const user = await evalUser();
  const badToken = await postChat({ text: 'hello' }, 'not-a-valid-token');
  assert.equal(badToken.status, 401);
  assert.equal((await badToken.json()).error.code, 'UNAUTHENTICATED');

  for (const body of [
    {},
    { text: '' },
    { text: '   ' },
    { text: 'hello', extra: true },
    { text: 'hello', conversation_id: 'not-a-uuid' },
    { text: 'hello', approval_id: 123 },
    { text: 'x'.repeat(2001) },
  ]) {
    const res = await postChat(body, user.token);
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.match(res.headers.get('content-type') ?? '', /application\/json/);
    assert.equal((await res.json()).error.code, 'VALIDATION_FAILED');
  }

  const missingConversation = await postChat(
    {
      text: 'hello',
      conversation_id: '00000000-0000-4000-8000-000000000000',
    },
    user.token
  );
  assert.equal(missingConversation.status, 404);
  assert.equal((await missingConversation.json()).error.code, 'NOT_FOUND');

  const previewRes = await postChat({ text: 'order D0001' }, user.token);
  const previewEvents = await readNdjson(previewRes);
  const conversationId = previewEvents.find((event) => event.type === 'start')
    .conversation_id;
  const mismatchRes = await postChat(
    {
      conversation_id: conversationId,
      text: 'yes',
      approval_id: 'wrong-approval-id',
    },
    user.token
  );
  assert.equal(mismatchRes.status, 200);
  assert.match(
    mismatchRes.headers.get('content-type') ?? '',
    /application\/x-ndjson/
  );
  const mismatchEvents = await readNdjson(mismatchRes);
  assert.ok(
    mismatchEvents.some(
      (event) =>
        event.type === 'warning' && event.code === 'APPROVAL_MISMATCH'
    )
  );
  assert.equal(
    mismatchEvents.some((event) => event.type === 'order'),
    false
  );
  const done = mismatchEvents.find((event) => event.type === 'done');
  assert.equal(done.outcome, 'safe_fallback');
  assert.equal(done.model_calls, 0);
  assert.equal(await prisma.order.count(), 0);
});

test('order SSE streams snapshots, heartbeat and terminal DELIVERED status', async () => {
  const user = await evalUser({ budget: 500 });
  const placed = await createOrder(user);
  const abort = new AbortController();
  const sse = await fetch(`${baseUrl}/api/orders/${placed.order_id}/events`, {
    headers: user.headers,
    signal: abort.signal,
  });
  assert.equal(sse.status, 200);
  assert.match(sse.headers.get('content-type') ?? '', /text\/event-stream/);
  assert.match(sse.headers.get('cache-control') ?? '', /no-cache/);
  const reader = createSseReader(sse);

  const snapshot = await reader.waitFor((event) => event.event === 'snapshot');
  assert.equal(snapshot.data.type, 'snapshot');
  assert.equal(snapshot.data.order_id, placed.order_id);
  assert.equal(snapshot.data.status, 'PLACED');
  assert.equal(snapshot.data.total, 343);
  assert.equal(snapshot.data.currency, 'INR');
  assert.equal(Array.isArray(snapshot.data.timeline), true);
  assert.equal('address' in snapshot.data, false);

  const heartbeat = await reader.waitFor(
    (event) => event.event === 'heartbeat'
  );
  assert.equal(heartbeat.data.type, 'heartbeat');
  assert.equal(heartbeat.data.order_id, placed.order_id);
  assert.equal(heartbeat.data.status, 'PLACED');

  advance(15);
  const accepted = await reader.waitFor(
    (event) => event.event === 'status' && event.data.status === 'ACCEPTED'
  );
  assert.equal(accepted.data.previous_status, 'PLACED');

  advance(15);
  const preparing = await reader.waitFor(
    (event) => event.event === 'status' && event.data.status === 'PREPARING'
  );
  assert.equal(preparing.data.previous_status, 'ACCEPTED');

  advance(30);
  const outForDelivery = await reader.waitFor(
    (event) =>
      event.event === 'status' && event.data.status === 'OUT_FOR_DELIVERY'
  );
  assert.equal(outForDelivery.data.previous_status, 'PREPARING');

  advance(35);
  const delivered = await reader.waitFor(
    (event) => event.event === 'status' && event.data.status === 'DELIVERED'
  );
  assert.equal(delivered.data.previous_status, 'OUT_FOR_DELIVERY');
  await reader.waitForDone();
  assert.deepEqual(
    reader.events
      .filter((event) => event.event === 'status')
      .map((event) => event.data.status),
    ['ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED']
  );
  abort.abort();

  const reconnect = await fetch(
    `${baseUrl}/api/orders/${placed.order_id}/events`,
    { headers: user.headers }
  );
  assert.equal(reconnect.status, 200);
  const reconnectReader = createSseReader(reconnect);
  const reconnectedSnapshot = await reconnectReader.waitFor(
    (event) => event.event === 'snapshot'
  );
  assert.equal(reconnectedSnapshot.data.status, 'DELIVERED');
  await reconnectReader.waitForDone();
});

test('order SSE cancellation is terminal and cross-user or invalid access is rejected', async () => {
  const owner = await evalUser();
  const other = await evalUser();
  const placed = await createOrder(owner);
  const abort = new AbortController();
  const sse = await fetch(`${baseUrl}/api/orders/${placed.order_id}/events`, {
    headers: owner.headers,
    signal: abort.signal,
  });
  const reader = createSseReader(sse);
  const initial = await reader.waitFor((event) => event.event === 'snapshot');
  assert.equal(initial.data.status, 'PLACED');

  const cancelRes = await fetch(
    `${baseUrl}/api/commerce/orders/${placed.order_id}/cancel`,
    {
      method: 'POST',
      headers: { ...owner.headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    }
  );
  const cancelBody = await cancelRes.json();
  assert.equal(cancelRes.status, 200, JSON.stringify(cancelBody));
  assert.equal(cancelBody.status, 'CANCELLED');

  const cancelled = await reader.waitFor(
    (event) => event.event === 'status' && event.data.status === 'CANCELLED'
  );
  assert.equal(cancelled.data.previous_status, 'PLACED');
  await reader.waitForDone();
  assert.deepEqual(
    reader.events
      .filter((event) => event.event === 'status')
      .map((event) => event.data.status),
    ['CANCELLED']
  );
  abort.abort();

  const foreign = await fetch(
    `${baseUrl}/api/orders/${placed.order_id}/events`,
    { headers: other.headers }
  );
  assert.equal(foreign.status, 404);
  assert.match(foreign.headers.get('content-type') ?? '', /application\/json/);
  assert.equal((await foreign.json()).error.code, 'NOT_FOUND');

  const invalid = await fetch(`${baseUrl}/api/orders/not-a-uuid/events`, {
    headers: owner.headers,
  });
  assert.equal(invalid.status, 400);
  assert.equal((await invalid.json()).error.code, 'VALIDATION_FAILED');

  const reconnect = await fetch(
    `${baseUrl}/api/orders/${placed.order_id}/events`,
    { headers: owner.headers }
  );
  const reconnectReader = createSseReader(reconnect);
  const snapshot = await reconnectReader.waitFor(
    (event) => event.event === 'snapshot'
  );
  assert.equal(snapshot.data.status, 'CANCELLED');
  await reconnectReader.waitForDone();
});

test('order SSE reconnect returns current status and disconnect stops polling', async () => {
  const user = await evalUser();
  const placed = await createOrder(user);
  advance(30);
  const abort = new AbortController();
  const first = await fetch(`${baseUrl}/api/orders/${placed.order_id}/events`, {
    headers: user.headers,
    signal: abort.signal,
  });
  const firstReader = createSseReader(first);
  const snapshot = await firstReader.waitFor(
    (event) => event.event === 'snapshot'
  );
  assert.equal(snapshot.data.status, 'PREPARING');
  abort.abort();
  await sleep(30);

  const health = await fetch(`${baseUrl}/health`);
  assert.equal(health.status, 200);

  // Directly observe router cleanup with a fake order service so no timer
  // polling continues after the client disconnects.
  let pollCalls = 0;
  const fakeOrder = {
    order_id: '00000000-0000-4000-8000-000000000001',
    status: 'PLACED',
    total: 343,
    currency: 'INR',
    eta_minutes: 20,
    item_count: 1,
    cancelable: true,
    placed_at: new Date(currentTime).toISOString(),
    cancelled_at: null,
    restaurant: { id: 'R001', name: 'Test' },
    timeline: [],
  };
  const fakeService = {
    async getOrder(userId, orderId) {
      pollCalls += 1;
      if (userId !== 'user-1' || orderId !== fakeOrder.order_id) {
        throw new HttpError(404, 'NOT_FOUND', 'Order not found');
      }
      return { ...fakeOrder };
    },
  };
  const testApp = express();
  testApp.use(
    createOrderEventsRouter({
      service: fakeService,
      requireAuth(req, res, next) {
        req.auth = { user: { id: 'user-1' } };
        next();
      },
      heartbeatMs: 25,
      pollMs: 15,
      now: () => new Date(currentTime),
    })
  );
  const server = testApp.listen(0, '127.0.0.1');
  await once(server, 'listening');
  openServers.add(server);
  const { port } = server.address();
  try {
    const fakeAbort = new AbortController();
    const fakeSse = await fetch(
      `http://127.0.0.1:${port}/api/orders/${fakeOrder.order_id}/events`,
      { signal: fakeAbort.signal }
    );
    const fakeReader = createSseReader(fakeSse);
    const fakeSnapshot = await fakeReader.waitFor(
      (event) => event.event === 'snapshot'
    );
    assert.equal(fakeSnapshot.data.status, 'PLACED');
    await sleep(40);
    assert.ok(pollCalls >= 1);
    fakeAbort.abort();
    await sleep(60);
    const callsAfterDisconnect = pollCalls;
    await sleep(120);
    assert.equal(pollCalls, callsAfterDisconnect);
  } finally {
    await stopServer(server);
    openServers.delete(server);
  }
});

test('POST /api/chat order events expose the status timeline for placement, tracking and terminal cancellation', async () => {
  const user = await evalUser({ budget: 500 });

  const previewRes = await postChat({ text: 'order D0001' }, user.token);
  const previewEvents = await readNdjson(previewRes);
  const conversationId = previewEvents.find((event) => event.type === 'start')
    .conversation_id;
  const approvalId = previewEvents.find((event) => event.type === 'preview')
    .preview.confirmation_id;

  const approvalRes = await postChat(
    { conversation_id: conversationId, text: 'yes', approval_id: approvalId },
    user.token
  );
  const approvalEvents = await readNdjson(approvalRes);
  const placed = approvalEvents.find((event) => event.type === 'order');
  assert.ok(placed);
  assert.equal(placed.status, 'PLACED');
  assert.deepEqual(
    placed.timeline.map((entry) => entry.status),
    [
      'PLACED',
      'ACCEPTED',
      'PREPARING',
      'OUT_FOR_DELIVERY',
      'DELIVERED',
    ]
  );
  assert.equal('address' in placed, false);
  assert.equal('confirmation_id' in placed, false);

  const trackRes = await postChat(
    { conversation_id: conversationId, text: 'track order' },
    user.token
  );
  const trackEvents = await readNdjson(trackRes);
  const tracked = trackEvents.find((event) => event.type === 'order');
  assert.ok(tracked);
  assert.equal(tracked.order_id, placed.order_id);
  assert.equal(tracked.status, 'PLACED');
  assert.deepEqual(
    tracked.timeline.map((entry) => entry.status),
    [
      'PLACED',
      'ACCEPTED',
      'PREPARING',
      'OUT_FOR_DELIVERY',
      'DELIVERED',
    ]
  );
  const trackDone = trackEvents.find((event) => event.type === 'done');
  assert.equal(trackDone.model_calls, 0);
  assert.equal(trackDone.provider_requests, 0);
  assert.equal(trackDone.tool_calls, 1);
  const trackMessage = trackEvents.find(
    (event) => event.type === 'message_delta'
  );
  assert.match(trackMessage.text, /order progress/i);

  const cancelRes = await postChat(
    { conversation_id: conversationId, text: 'cancel order' },
    user.token
  );
  const cancelEvents = await readNdjson(cancelRes);
  const cancelled = cancelEvents.find((event) => event.type === 'order');
  assert.ok(cancelled);
  assert.equal(cancelled.order_id, placed.order_id);
  assert.equal(cancelled.status, 'CANCELLED');
  assert.equal(cancelled.timeline.at(-1).status, 'CANCELLED');
  assert.equal(cancelled.timeline.at(-1).completed, true);
  assert.equal(
    cancelled.timeline.some((entry) =>
      ['PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'].includes(entry.status)
    ),
    false
  );
  assert.equal('address' in cancelled, false);
  const cancelledMessage = cancelEvents.find(
    (event) => event.type === 'message_delta'
  );
  assert.match(cancelledMessage.text, /cancelled/i);
  assert.match(cancelledMessage.text, /Your orders/i);
  const cancelDone = cancelEvents.find((event) => event.type === 'done');
  assert.equal(cancelDone.outcome, 'cancelled');
  assert.equal(cancelDone.model_calls, 0);

  const stored = await prisma.order.findUnique({
    where: { id: placed.order_id },
  });
  assert.ok(stored.cancelledAt);
  assert.equal(await prisma.order.count(), 1);
});

test('review existing cart uses one MCP preview and lists only owned conversations', async () => {
  const user = await evalUser();
  const other = await evalUser();
  const added = await fetch(baseUrl + '/api/commerce/cart/items', {
    method: 'POST', headers: { ...user.headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ dish_id: 'D0604', quantity: 1 }),
  });
  assert.equal(added.status, 200, await added.text());
  const response = await postChat({ text: 'Preview my order' }, user.token);
  assert.equal(response.status, 200);
  const events = (await response.text()).trim().split('\n').map(JSON.parse);
  const preview = events.find(event => event.type === 'preview')?.preview;
  assert.ok(preview?.confirmation_id);
  assert.deepEqual(events.filter(e => e.type === 'tool_start').map(e => e.tool), ['preview_order']);
  const done = events.find(e => e.type === 'done');
  assert.equal(done.outcome, 'preview_ready');
  assert.equal(done.mode, 'rules');
  assert.equal(await prisma.order.count(), 0);
  const id = events.find(e => e.type === 'start').conversation_id;
  const list = await fetch(baseUrl + '/api/chat/conversations', { headers: user.headers });
  assert.equal(list.status, 200);
  const body = await list.json();
  assert.deepEqual(body.conversations.map(row => row.id), [id]);
  assert.equal(body.conversations[0].title, 'Preview my order');
  assert.equal(JSON.stringify(body).includes(preview.confirmation_id), false);
  const foreign = await fetch(baseUrl + '/api/chat/conversations', { headers: other.headers });
  assert.deepEqual((await foreign.json()).conversations, []);
  const approve = await postChat({ conversation_id: id, text: 'yes', approval_id: preview.confirmation_id }, user.token);
  assert.ok((await approve.text()).includes('order_placed'));
  assert.equal(await prisma.order.count(), 1);
});


test('browser-cookie chat uses a separate revocable internal MCP credential to preview and approve', async () => {
  const origin = new URL(config.WEB_ORIGIN).origin;
  const signup = await fetch(baseUrl + '/api/auth/signup', {
    method: 'POST', headers: { Origin: origin, 'X-Twiggy-Web': '1', 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'cookie-chat@example.test', password: 'QA-only-cookie-password',
      profile: { diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 600,
        address: 'Synthetic QA address', lat: 12.9716, lng: 77.5946 } }),
  });
  assert.equal(signup.status, 201, await signup.clone().text());
  const session = await signup.json();
  const headers = { Origin: origin, Cookie: signup.headers.get('set-cookie').split(';')[0],
    'X-Twiggy-Web': '1', 'X-Twiggy-Session': session.sessionId, 'Content-Type': 'application/json' };
  const chat = body => fetch(baseUrl + '/api/chat', { method: 'POST', headers, body: JSON.stringify(body) });
  const previewRes = await chat({ text: 'Order one Kadai Paneer D0604, budget 600 maximum, no peanuts' });
  assert.equal(previewRes.status, 200);
  const previewEvents = await readNdjson(previewRes);
  const preview = previewEvents.find(e => e.type === 'preview');
  assert.equal(preview.preview.total, 272);
  assert.equal(await prisma.order.count({where:{userId:session.user.id}}), 0);
  const approval = await chat({ text: 'approve order', approval_id: preview.preview.confirmation_id,
    conversation_id: previewEvents.find(e=>e.type==='start').conversation_id });
  assert.equal(approval.status, 200);
  assert.ok((await readNdjson(approval)).some(e => e.type === 'order'));
  assert.equal(await prisma.order.count({where:{userId:session.user.id}}), 1);
  const sessions = await prisma.session.findMany({where:{userId:session.user.id}});
  assert.equal(sessions.length, 3);
  assert.equal(sessions.filter(s=>!s.revokedAt).length, 1);
});
