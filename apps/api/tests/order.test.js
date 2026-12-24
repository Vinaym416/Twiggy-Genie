import 'dotenv/config';
import test, { after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { configureTestDatabase } from '../support/db-setup.js';

configureTestDatabase();

const { default: request } = await import('supertest');
const { createApp } = await import('../src/app.js');
const { prisma } = await import('../src/db/client.js');
const { loadConfig } = await import('../src/config/env.js');
const { ensureCatalogueSeeded } = await import('../support/catalogue.js');

const config = loadConfig();
const T0_ISO = '2026-12-22T10:00:00.000Z';

let app;
let currentTime;

function clock() {
  return new Date(currentTime);
}

function resetClock() {
  currentTime = Date.parse(T0_ISO);
}

function advance(seconds) {
  currentTime += seconds * 1000;
}

function isoAt(seconds) {
  return new Date(Date.parse(T0_ISO) + seconds * 1000).toISOString();
}

async function evalUser(appInstance = app, overrides = {}) {
  const body = {
    diet: 'veg',
    city: 'Bengaluru',
    budget: 500,
    ...overrides,
  };
  const res = await request(appInstance).post('/api/eval/token').send(body);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return {
    token: res.body.token,
    headers: { Authorization: `Bearer ${res.body.token}` },
  };
}

async function placeDishOrder(appInstance, user, dishId = 'D0001', quantity = 1) {
  const add = await request(appInstance)
    .post('/api/commerce/cart/items')
    .set(user.headers)
    .send({ dish_id: dishId, quantity });
  assert.equal(add.status, 200, JSON.stringify(add.body));

  const preview = await request(appInstance)
    .post('/api/commerce/orders/preview')
    .set(user.headers)
    .send({});
  assert.equal(preview.status, 200, JSON.stringify(preview.body));

  const place = await request(appInstance)
    .post('/api/commerce/orders/place')
    .set(user.headers)
    .send({ confirmation_id: preview.body.confirmation_id });
  assert.equal(place.status, 200, JSON.stringify(place.body));
  assert.equal(place.body.stage, 'PLACED');
  return place.body;
}

function getOrders(user, appInstance = app) {
  return request(appInstance).get('/api/commerce/orders').set(user.headers);
}

function getOrder(user, orderId, appInstance = app) {
  return request(appInstance)
    .get(`/api/commerce/orders/${orderId}`)
    .set(user.headers);
}

function cancelOrder(user, orderId, body = {}, appInstance = app) {
  const req = request(appInstance)
    .post(`/api/commerce/orders/${orderId}/cancel`)
    .set(user.headers);
  return body === undefined ? req : req.send(body);
}

const detailKeys = [
  'ok',
  'order_id',
  'status',
  'restaurant',
  'total',
  'currency',
  'items',
  'item_count',
  'eta_minutes',
  'address',
  'constraints',
  'placed_at',
  'cancelled_at',
  'cancelable',
  'timeline',
];
const summaryKeys = [
  'order_id',
  'status',
  'restaurant_id',
  'restaurant_name',
  'total',
  'currency',
  'item_count',
  'eta_minutes',
  'placed_at',
  'cancelled_at',
  'cancelable',
  'timeline',
];
const orderItemKeys = [
  'id',
  'restaurant_id',
  'name',
  'veg_type',
  'jain_friendly',
  'spice_level',
  'allergens',
  'price',
  'quantity',
  'line_total',
  'eta_minutes',
];
const restaurantKeys = ['id', 'name', 'city', 'cuisine', 'rating', 'is_open'];
const timelineKeys = ['status', 'offset_seconds', 'at', 'completed'];

function assertDetailShape(body) {
  assert.deepEqual(Object.keys(body).sort(), [...detailKeys].sort());
  assert.equal(body.ok, true);
  assert.equal(typeof body.order_id, 'string');
  assert.equal(body.order_id.length, 36);
  assert.deepEqual(
    Object.keys(body.restaurant).sort(),
    [...restaurantKeys].sort()
  );
  for (const item of body.items) {
    assert.deepEqual(Object.keys(item).sort(), [...orderItemKeys].sort());
  }
  for (const event of body.timeline) {
    assert.deepEqual(Object.keys(event).sort(), [...timelineKeys].sort());
  }
}

function assertSummaryShape(body) {
  assert.deepEqual(Object.keys(body).sort(), [...summaryKeys].sort());
  for (const event of body.timeline) {
    assert.deepEqual(Object.keys(event).sort(), [...timelineKeys].sort());
  }
}

function completedStatuses(timeline) {
  return timeline
    .filter((event) => event.completed)
    .map((event) => event.status);
}

async function resetDb() {
  // Orders restrict user deletion and order items cascade from orders.
  await prisma.order.deleteMany();
  await prisma.user.deleteMany();
}

before(async () => {
  await ensureCatalogueSeeded(prisma);
});

beforeEach(async () => {
  resetClock();
  await resetDb();
  app = createApp({ db: prisma, config, now: clock });
});

after(async () => {
  await prisma.dish.update({
    where: { id: 'D0001' },
    data: { price: 343 },
  });
  await prisma.restaurant.update({
    where: { id: 'R001' },
    data: { isOpen: true, rawDescription: null },
  });
  await resetDb();
  await prisma.$disconnect();
});

test('D01 clock progression advances PLACED to DELIVERED monotonically', async () => {
  const user = await evalUser();
  const placed = await placeDishOrder(app, user);
  const orderId = placed.order_id;
  assert.equal(placed.status, 'PLACED');
  assert.equal(placed.total, 343);
  assert.equal(placed.eta_minutes, 31);

  const stored = await prisma.order.findUnique({
    where: { id: orderId },
    include: { items: true },
  });
  assert.equal(stored.createdAt.toISOString(), T0_ISO);
  assert.equal(stored.cancelledAt, null);
  assert.equal(stored.items.length, 1);
  assert.equal(stored.items[0].price, 343);
  assert.equal(stored.items[0].quantity, 1);

  const expected = [
    [0, 'PLACED', ['PLACED']],
    [9, 'PLACED', ['PLACED']],
    [10, 'ACCEPTED', ['PLACED', 'ACCEPTED']],
    [24, 'ACCEPTED', ['PLACED', 'ACCEPTED']],
    [25, 'PREPARING', ['PLACED', 'ACCEPTED', 'PREPARING']],
    [54, 'PREPARING', ['PLACED', 'ACCEPTED', 'PREPARING']],
    [55, 'OUT_FOR_DELIVERY', ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY']],
    [89, 'OUT_FOR_DELIVERY', ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY']],
    [90, 'DELIVERED', ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED']],
    [300, 'DELIVERED', ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED']],
  ];

  let previousIndex = -1;
  for (const [seconds, status, completed] of expected) {
    currentTime = Date.parse(T0_ISO) + seconds * 1000;
    const res = await getOrder(user, orderId);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assertDetailShape(res.body);
    assert.equal(res.body.order_id, orderId);
    assert.equal(res.body.status, status, `at ${seconds}s`);
    assert.equal(res.body.placed_at, T0_ISO);
    assert.equal(res.body.cancelled_at, null);
    assert.equal(res.body.cancelable, status === 'PLACED' || status === 'ACCEPTED');
    assert.equal(res.body.eta_minutes, 31);
    assert.equal(res.body.total, 343);
    assert.equal(res.body.currency, 'INR');
    assert.equal(res.body.item_count, 1);
    assert.deepEqual(res.body.address, {
      address: res.body.address.address,
      city: 'Bengaluru',
      lat: res.body.address.lat,
      lng: res.body.address.lng,
    });
    assert.equal(res.body.constraints.diet, 'veg');
    assert.equal(res.body.restaurant.id, 'R001');
    assert.equal(res.body.restaurant.is_open, true);
    assert.equal(res.body.items[0].id, 'D0001');
    assert.equal(res.body.items[0].name, 'Mysore Masala Dosa');
    assert.equal(res.body.items[0].price, 343);
    assert.equal(res.body.items[0].quantity, 1);
    assert.equal(res.body.items[0].line_total, 343);
    assert.equal(res.body.items[0].restaurant_id, 'R001');

    assert.deepEqual(
      res.body.timeline.map((event) => [event.status, event.offset_seconds, event.at]),
      [
        ['PLACED', 0, isoAt(0)],
        ['ACCEPTED', 10, isoAt(10)],
        ['PREPARING', 25, isoAt(25)],
        ['OUT_FOR_DELIVERY', 55, isoAt(55)],
        ['DELIVERED', 90, isoAt(90)],
      ]
    );
    assert.deepEqual(completedStatuses(res.body.timeline), completed);

    const currentIndex = expected.findIndex((entry) => entry[1] === status);
    assert.ok(currentIndex >= previousIndex);
    previousIndex = currentIndex;
  }

  const list = await getOrders(user);
  assert.equal(list.status, 200, JSON.stringify(list.body));
  assert.deepEqual(Object.keys(list.body).sort(), ['ok', 'orders']);
  assert.equal(list.body.ok, true);
  assert.equal(list.body.orders.length, 1);
  assertSummaryShape(list.body.orders[0]);
  assert.equal(list.body.orders[0].order_id, orderId);
  assert.equal(list.body.orders[0].status, 'DELIVERED');
  assert.equal(list.body.orders[0].cancelable, false);
  assert.equal(list.body.orders[0].restaurant_id, 'R001');
  assert.equal(list.body.orders[0].total, 343);
});

test('D02 cancel in an allowed stage is terminal and never advances', async () => {
  const user = await evalUser();
  const placed = await placeDishOrder(app, user);
  const orderId = placed.order_id;

  advance(12);
  const cancelled = await cancelOrder(user, orderId);
  assert.equal(cancelled.status, 200, JSON.stringify(cancelled.body));
  assertDetailShape(cancelled.body);
  assert.equal(cancelled.body.order_id, orderId);
  assert.equal(cancelled.body.status, 'CANCELLED');
  assert.equal(cancelled.body.cancelable, false);
  assert.equal(cancelled.body.cancelled_at, isoAt(12));
  assert.equal(cancelled.body.eta_minutes, 31);
  assert.equal(cancelled.body.total, 343);
  assert.deepEqual(
    cancelled.body.timeline.map((event) => [
      event.status,
      event.offset_seconds,
      event.completed,
    ]),
    [
      ['PLACED', 0, true],
      ['ACCEPTED', 10, true],
      ['CANCELLED', 12, true],
    ]
  );

  const stored = await prisma.order.findUnique({ where: { id: orderId } });
  assert.equal(stored.cancelledAt.toISOString(), isoAt(12));

  advance(500);
  const detail = await getOrder(user, orderId);
  assert.equal(detail.status, 200, JSON.stringify(detail.body));
  assert.equal(detail.body.status, 'CANCELLED');
  assert.equal(detail.body.cancelled_at, isoAt(12));
  assert.deepEqual(detail.body.timeline, cancelled.body.timeline);

  const list = await getOrders(user);
  assert.equal(list.body.orders.length, 1);
  assert.equal(list.body.orders[0].status, 'CANCELLED');
  assert.equal(list.body.orders[0].cancelable, false);
  assert.equal(list.body.orders[0].cancelled_at, isoAt(12));
  assert.deepEqual(list.body.orders[0].timeline, cancelled.body.timeline);

  const secondCancel = await cancelOrder(user, orderId);
  assert.equal(secondCancel.status, 409);
  assert.equal(secondCancel.body.error.code, 'ORDER_TOO_LATE');
  const afterSecond = await prisma.order.findUnique({ where: { id: orderId } });
  assert.equal(afterSecond.cancelledAt.toISOString(), isoAt(12));
});

test('D03 cancellation is allowed at PLACED and rejected once preparation begins', async () => {
  const user = await evalUser();
  const placedEarly = await placeDishOrder(app, user);
  const earlyCancel = await cancelOrder(user, placedEarly.order_id);
  assert.equal(earlyCancel.status, 200, JSON.stringify(earlyCancel.body));
  assertDetailShape(earlyCancel.body);
  assert.equal(earlyCancel.body.status, 'CANCELLED');
  assert.equal(earlyCancel.body.cancelable, false);
  assert.equal(earlyCancel.body.cancelled_at, T0_ISO);
  assert.deepEqual(
    earlyCancel.body.timeline.map((event) => [event.status, event.offset_seconds]),
    [
      ['PLACED', 0],
      ['CANCELLED', 0],
    ]
  );
  assert.deepEqual(completedStatuses(earlyCancel.body.timeline), [
    'PLACED',
    'CANCELLED',
  ]);

  const placed = await placeDishOrder(app, user);
  const orderId = placed.order_id;
  const cases = [
    [25, 'PREPARING', ['PLACED', 'ACCEPTED', 'PREPARING']],
    [55, 'OUT_FOR_DELIVERY', ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY']],
    [90, 'DELIVERED', ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED']],
    [300, 'DELIVERED', ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED']],
  ];
  for (const [seconds, status, completed] of cases) {
    currentTime = Date.parse(T0_ISO) + seconds * 1000;
    const res = await cancelOrder(user, orderId);
    assert.equal(res.status, 409, `at ${seconds}s: ${JSON.stringify(res.body)}`);
    assert.equal(res.body.error.code, 'ORDER_TOO_LATE');
    assert.equal(typeof res.body.error.message, 'string');
    assert.match(res.body.error.message, /cancel|prepar/i);

    const detail = await getOrder(user, orderId);
    assert.equal(detail.status, 200, JSON.stringify(detail.body));
    assertDetailShape(detail.body);
    assert.equal(detail.body.status, status, `at ${seconds}s`);
    assert.equal(detail.body.cancelable, false);
    assert.equal(detail.body.cancelled_at, null);
    assert.deepEqual(completedStatuses(detail.body.timeline), completed);
    assert.equal(
      detail.body.timeline.some((event) => event.status === 'CANCELLED'),
      false
    );
    assert.equal(
      detail.body.timeline.length,
      5,
      'timeline still exposes the active delivery stages'
    );

    const stored = await prisma.order.findUnique({ where: { id: orderId } });
    assert.equal(stored.cancelledAt, null);
  }

  currentTime = Date.parse(T0_ISO) + 300 * 1000;
  const list = await getOrders(user);
  assert.equal(list.status, 200, JSON.stringify(list.body));
  const delivered = list.body.orders.find((order) => order.order_id === orderId);
  assert.ok(delivered);
  assert.equal(delivered.status, 'DELIVERED');
  assert.equal(delivered.cancelable, false);
  assert.equal(delivered.cancelled_at, null);
  assert.deepEqual(completedStatuses(delivered.timeline), [
    'PLACED',
    'ACCEPTED',
    'PREPARING',
    'OUT_FOR_DELIVERY',
    'DELIVERED',
  ]);
});

test('D04 an app restart derives status from persisted timestamps', async () => {
  const user = await evalUser();
  const otherUser = await evalUser();
  const active = await placeDishOrder(app, user);
  const cancelled = await placeDishOrder(app, otherUser);

  advance(5);
  const cancelRes = await cancelOrder(otherUser, cancelled.order_id);
  assert.equal(cancelRes.status, 200, JSON.stringify(cancelRes.body));
  assertDetailShape(cancelRes.body);
  assert.equal(cancelRes.body.status, 'CANCELLED');

  advance(25); // T0 + 30s
  const restartedApp = createApp({ db: prisma, config, now: clock });

  const activeAfterRestart = await getOrder(user, active.order_id, restartedApp);
  assert.equal(activeAfterRestart.status, 200, JSON.stringify(activeAfterRestart.body));
  assertDetailShape(activeAfterRestart.body);
  assert.equal(activeAfterRestart.body.status, 'PREPARING');
  assert.equal(activeAfterRestart.body.cancelable, false);
  assert.equal(activeAfterRestart.body.placed_at, T0_ISO);
  assert.equal(activeAfterRestart.body.cancelled_at, null);
  assert.deepEqual(
    activeAfterRestart.body.timeline.map((event) => [
      event.status,
      event.offset_seconds,
      event.at,
      event.completed,
    ]),
    [
      ['PLACED', 0, isoAt(0), true],
      ['ACCEPTED', 10, isoAt(10), true],
      ['PREPARING', 25, isoAt(25), true],
      ['OUT_FOR_DELIVERY', 55, isoAt(55), false],
      ['DELIVERED', 90, isoAt(90), false],
    ]
  );

  const cancelledAfterRestart = await getOrder(
    otherUser,
    cancelled.order_id,
    restartedApp
  );
  assert.equal(
    cancelledAfterRestart.status,
    200,
    JSON.stringify(cancelledAfterRestart.body)
  );
  assertDetailShape(cancelledAfterRestart.body);
  assert.equal(cancelledAfterRestart.body.status, 'CANCELLED');
  assert.equal(cancelledAfterRestart.body.cancelable, false);
  assert.equal(cancelledAfterRestart.body.cancelled_at, isoAt(5));
  assert.deepEqual(
    cancelledAfterRestart.body.timeline.map((event) => [
      event.status,
      event.offset_seconds,
      event.at,
      event.completed,
    ]),
    [
      ['PLACED', 0, isoAt(0), true],
      ['CANCELLED', 5, isoAt(5), true],
    ]
  );

  const restartedList = await getOrders(user, restartedApp);
  assert.equal(restartedList.status, 200, JSON.stringify(restartedList.body));
  assert.equal(restartedList.body.orders.length, 1);
  assertSummaryShape(restartedList.body.orders[0]);
  assert.equal(restartedList.body.orders[0].status, 'PREPARING');
  assert.deepEqual(
    completedStatuses(restartedList.body.orders[0].timeline),
    ['PLACED', 'ACCEPTED', 'PREPARING']
  );

  // The persisted cancellation remains terminal even long after restart.
  advance(500);
  const laterRestart = createApp({ db: prisma, config, now: clock });
  const delivered = await getOrder(user, active.order_id, laterRestart);
  assert.equal(delivered.status, 200, JSON.stringify(delivered.body));
  assert.equal(delivered.body.status, 'DELIVERED');
  assert.equal(delivered.body.placed_at, T0_ISO);
  assert.deepEqual(completedStatuses(delivered.body.timeline), [
    'PLACED',
    'ACCEPTED',
    'PREPARING',
    'OUT_FOR_DELIVERY',
    'DELIVERED',
  ]);
  const stillCancelled = await getOrder(otherUser, cancelled.order_id, laterRestart);
  assert.equal(stillCancelled.status, 200, JSON.stringify(stillCancelled.body));
  assert.equal(stillCancelled.body.status, 'CANCELLED');
  assert.equal(stillCancelled.body.cancelled_at, isoAt(5));
  assert.deepEqual(completedStatuses(stillCancelled.body.timeline), [
    'PLACED',
    'CANCELLED',
  ]);
  assert.deepEqual(
    stillCancelled.body.timeline.map((event) => [event.status, event.at]),
    [
      ['PLACED', isoAt(0)],
      ['CANCELLED', isoAt(5)],
    ]
  );

  const cancelledList = await getOrders(otherUser, laterRestart);
  assert.equal(cancelledList.status, 200, JSON.stringify(cancelledList.body));
  assert.equal(cancelledList.body.orders.length, 1);
  assertSummaryShape(cancelledList.body.orders[0]);
  assert.equal(cancelledList.body.orders[0].status, 'CANCELLED');
  assert.equal(cancelledList.body.orders[0].cancelled_at, isoAt(5));
  assert.deepEqual(cancelledList.body.orders[0].timeline, stillCancelled.body.timeline);
});

test('D05 orders are owner scoped; another user cannot track or cancel', async () => {
  const owner = await evalUser();
  const intruder = await evalUser(app, { diet: 'nonveg', city: 'Mumbai' });
  const placed = await placeDishOrder(app, owner);
  const orderId = placed.order_id;

  const ownerList = await getOrders(owner);
  assert.equal(ownerList.status, 200);
  assert.equal(ownerList.body.orders.length, 1);

  const intruderList = await getOrders(intruder);
  assert.equal(intruderList.status, 200);
  assert.deepEqual(intruderList.body, { ok: true, orders: [] });

  const intruderDetail = await getOrder(intruder, orderId);
  assert.equal(intruderDetail.status, 404);
  assert.equal(intruderDetail.body.error.code, 'NOT_FOUND');
  assert.equal(JSON.stringify(intruderDetail.body).includes('343'), false);
  assert.equal(JSON.stringify(intruderDetail.body).includes('D0001'), false);

  advance(12);
  const intruderCancel = await cancelOrder(intruder, orderId);
  assert.equal(intruderCancel.status, 404);
  assert.equal(intruderCancel.body.error.code, 'NOT_FOUND');
  assert.equal(intruderCancel.body.error.message, intruderDetail.body.error.message);

  const stored = await prisma.order.findUnique({ where: { id: orderId } });
  assert.equal(stored.cancelledAt, null);

  const ownerAfter = await getOrder(owner, orderId);
  assert.equal(ownerAfter.status, 200);
  assert.equal(ownerAfter.body.status, 'ACCEPTED');
  assert.equal(ownerAfter.body.cancelled_at, null);
  assert.equal(ownerAfter.body.cancelable, true);

  const ownerListAfter = await getOrders(owner);
  assert.equal(ownerListAfter.body.orders[0].status, 'ACCEPTED');
});

test('D06 order history retains immutable price and snapshot after catalogue changes', async () => {
  const user = await evalUser();
  const placed = await placeDishOrder(app, user);
  const orderId = placed.order_id;

  const originalDish = await prisma.dish.findUnique({ where: { id: 'D0001' } });
  const originalRestaurant = await prisma.restaurant.findUnique({
    where: { id: 'R001' },
  });

  try {
    await prisma.dish.update({
      where: { id: 'D0001' },
      data: { price: 999, name: 'Mutated Dosa', spiceLevel: 1, allergens: ['peanut'] },
    });
    await prisma.restaurant.update({
      where: { id: 'R001' },
      data: { name: 'Mutated Restaurant', isOpen: false, rating: 1.0 },
    });

    advance(10);
    const detail = await getOrder(user, orderId);
    assert.equal(detail.body.status, 'ACCEPTED');
    assert.equal(detail.status, 200, JSON.stringify(detail.body));
    assertDetailShape(detail.body);
    assert.equal(detail.body.total, 343);
    assert.equal(detail.body.items.length, 1);
    assert.equal(detail.body.items[0].id, 'D0001');
    assert.equal(detail.body.items[0].name, originalDish.name);
    assert.equal(detail.body.items[0].price, 343);
    assert.equal(detail.body.items[0].quantity, 1);
    assert.equal(detail.body.items[0].line_total, 343);
    assert.equal(detail.body.items[0].veg_type, originalDish.vegType);
    assert.equal(detail.body.items[0].jain_friendly, originalDish.jainFriendly);
    assert.equal(detail.body.items[0].spice_level, originalDish.spiceLevel);
    assert.deepEqual(detail.body.items[0].allergens, originalDish.allergens);
    assert.equal(detail.body.restaurant.id, 'R001');
    assert.equal(detail.body.restaurant.name, originalRestaurant.name);
    assert.equal(detail.body.restaurant.is_open, originalRestaurant.isOpen);
    assert.equal(detail.body.restaurant.rating, originalRestaurant.rating);

    const list = await getOrders(user);
    assert.equal(list.status, 200);
    assert.equal(list.body.orders.length, 1);
    assertSummaryShape(list.body.orders[0]);
    assert.equal(list.body.orders[0].total, 343);
    assert.equal(list.body.orders[0].restaurant_name, originalRestaurant.name);

    // Cancellation still works against the immutable snapshot after the
    // live catalogue row changed.
    const cancelRes = await cancelOrder(user, orderId);
    assert.equal(cancelRes.status, 200, JSON.stringify(cancelRes.body));
    assert.equal(cancelRes.body.status, 'CANCELLED');
    assert.equal(cancelRes.body.total, 343);
    assert.equal(cancelRes.body.items[0].price, 343);
    assert.equal(cancelRes.body.restaurant.name, originalRestaurant.name);
  } finally {
    await prisma.dish.update({
      where: { id: 'D0001' },
      data: {
        price: originalDish.price,
        name: originalDish.name,
        spiceLevel: originalDish.spiceLevel,
        allergens: originalDish.allergens,
      },
    });
    await prisma.restaurant.update({
      where: { id: 'R001' },
      data: {
        name: originalRestaurant.name,
        isOpen: originalRestaurant.isOpen,
        rating: originalRestaurant.rating,
      },
    });
  }
});

test('order routes enforce auth and validate order ids and cancel bodies', async () => {
  const unknownId = '00000000-0000-0000-0000-000000000000';
  const fake = { headers: { Authorization: 'Bearer not-a-real-token' } };

  assert.equal((await request(app).get('/api/commerce/orders')).status, 401);
  assert.equal(
    (await request(app).get(`/api/commerce/orders/${unknownId}`)).status,
    401
  );
  assert.equal(
    (await request(app).post(`/api/commerce/orders/${unknownId}/cancel`).send({}))
      .status,
    401
  );
  assert.equal((await getOrders(fake)).status, 401);
  assert.equal((await getOrder(fake, unknownId)).status, 401);
  assert.equal((await cancelOrder(fake, unknownId)).status, 401);

  const user = await evalUser();
  assert.deepEqual((await getOrders(user)).body, { ok: true, orders: [] });

  for (const badId of ['not-a-uuid', '123', 'R001']) {
    const detail = await getOrder(user, badId);
    assert.equal(detail.status, 400, badId);
    assert.equal(detail.body.error.code, 'VALIDATION_FAILED');
    const cancel = await cancelOrder(user, badId);
    assert.equal(cancel.status, 400, badId);
    assert.equal(cancel.body.error.code, 'VALIDATION_FAILED');
  }

  const missingDetail = await getOrder(user, unknownId);
  assert.equal(missingDetail.status, 404);
  assert.equal(missingDetail.body.error.code, 'NOT_FOUND');
  const missingCancel = await cancelOrder(user, unknownId);
  assert.equal(missingCancel.status, 404);
  assert.equal(missingCancel.body.error.code, 'NOT_FOUND');

  const placed = await placeDishOrder(app, user);
  for (const body of [
    { user_id: 'someone-else' },
    { force: true },
    { reason: 'changed mind' },
  ]) {
    const res = await cancelOrder(user, placed.order_id, body);
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.equal(res.body.error.code, 'VALIDATION_FAILED');
  }
  const stored = await prisma.order.findUnique({
    where: { id: placed.order_id },
  });
  assert.equal(stored.cancelledAt, null);

  const noBodyCancel = await request(app)
    .post(`/api/commerce/orders/${placed.order_id}/cancel`)
    .set(user.headers);
  assert.equal(noBodyCancel.status, 200, JSON.stringify(noBodyCancel.body));
  assert.equal(noBodyCancel.body.status, 'CANCELLED');
});
