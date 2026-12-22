import 'dotenv/config';
import test, { after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { configureTestDatabase } from '../support/db-setup.js';

configureTestDatabase();

const { default: request } = await import('supertest');
const { createApp } = await import('../src/app.js');
const { prisma } = await import('../src/db/client.js');
const { loadConfig } = await import('../src/config/env.js');
const { hashToken } = await import('../src/auth/tokens.js');
const { ensureCatalogueSeeded } = await import('../support/catalogue.js');

const config = loadConfig();
let app;

const cartBaseKeys = [
  'ok',
  'cart_id',
  'version',
  'restaurant',
  'items',
  'subtotal',
  'total',
  'currency',
  'eta_minutes',
  'constraints',
  'default_budget',
  'over_budget',
  'checkout_eligible',
  'warnings',
];
const previewKeys = [
  ...cartBaseKeys,
  'confirmation_id',
  'expires_at',
  'approval_stage',
  'approvals_remaining',
  'snapshot_hash',
];
const reconfirmKeys = [...previewKeys, 'stage', 'order_id'];
const placedKeys = [
  'ok',
  'stage',
  'order_id',
  'restaurant_id',
  'status',
  'total',
  'currency',
  'eta_minutes',
  'cart_id',
  'cart_version',
  'cart_cleared',
];
const cartItemKeys = [
  'allergens',
  'eta_minutes',
  'id',
  'jain_friendly',
  'name',
  'prep_minutes',
  'price',
  'rating',
  'restaurant_id',
  'spice_level',
  'veg_type',
  'quantity',
  'line_total',
  'blocked',
  'block_reason',
  'block_message',
];
const restaurantKeys = ['city', 'cuisine', 'id', 'is_open', 'name', 'rating'];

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

function addItem(user, body, appInstance = app) {
  return request(appInstance)
    .post('/api/commerce/cart/items')
    .set(user.headers)
    .send(body);
}

function postPreview(user, body = {}, appInstance = app) {
  return request(appInstance)
    .post('/api/commerce/orders/preview')
    .set(user.headers)
    .send(body);
}

function postPlace(user, body, appInstance = app) {
  return request(appInstance)
    .post('/api/commerce/orders/place')
    .set(user.headers)
    .send(body);
}

function getCart(user, appInstance = app) {
  return request(appInstance).get('/api/commerce/cart').set(user.headers);
}

async function userRecord(user) {
  const record = await prisma.user.findFirst({
    where: { sessions: { some: { tokenHash: hashToken(user.token) } } },
    include: { profile: true, cart: true },
  });
  assert.ok(record && record.profile && record.cart);
  return record;
}

function assertPreviewShape(body) {
  assert.deepEqual(Object.keys(body).sort(), [...previewKeys].sort());
  if (body.restaurant !== null) {
    assert.deepEqual(
      Object.keys(body.restaurant).sort(),
      [...restaurantKeys].sort()
    );
  }
  for (const item of body.items) {
    assert.deepEqual(Object.keys(item).sort(), [...cartItemKeys].sort());
  }
}

function assertPlacedShape(body) {
  assert.deepEqual(Object.keys(body).sort(), [...placedKeys].sort());
  assert.equal(body.ok, true);
  assert.equal(body.stage, 'PLACED');
  assert.equal(body.status, 'PLACED');
  assert.equal(typeof body.order_id, 'string');
  assert.equal(body.cart_cleared, true);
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
  await resetDb();
  app = createApp({ db: prisma, config });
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

test('checkout routes require auth, validate payloads and reject empty/fake previews', async () => {
  const unauthPreview = await request(app).post('/api/commerce/orders/preview').send({});
  assert.equal(unauthPreview.status, 401);
  assert.equal(unauthPreview.body.error.code, 'UNAUTHENTICATED');

  const unauthPlace = await request(app)
    .post('/api/commerce/orders/place')
    .send({ confirmation_id: 'fake' });
  assert.equal(unauthPlace.status, 401);
  assert.equal(unauthPlace.body.error.code, 'UNAUTHENTICATED');

  const fake = { headers: { Authorization: 'Bearer not-a-real-token' } };
  assert.equal((await postPreview(fake)).status, 401);
  assert.equal(
    (await postPlace(fake, { confirmation_id: 'fake' })).status,
    401
  );

  const user = await evalUser();

  for (const body of [
    { user_id: 'someone-else' },
    { cart_id: '00000000-0000-0000-0000-000000000000' },
    { price: 1 },
    { max_total: 300 },
    { confirmation_id: 'x' },
  ]) {
    const res = await postPreview(user, body);
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.equal(res.body.error.code, 'VALIDATION_FAILED');
  }

  for (const body of [
    {},
    { confirmation_id: '' },
    { confirmation_id: '   ' },
    { confirmation_id: 123 },
    { confirmation_id: ['x'] },
    { confirmation_id: 'x'.repeat(513) },
    { confirmation_id: 'x', accept_budget_overage: 'yes' },
    { confirmation_id: 'x', accept_budget_overage: 1 },
    { confirmation_id: 'x', user_id: 'someone-else' },
    { confirmation_id: 'x', cart_id: 'x' },
    { confirmation_id: 'x', price: 1 },
    { confirmation_id: 'x', approved: true },
  ]) {
    const res = await postPlace(user, body);
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.equal(res.body.error.code, 'VALIDATION_FAILED');
  }

  const emptyPreview = await postPreview(user);
  assert.equal(emptyPreview.status, 409);
  assert.equal(emptyPreview.body.error.code, 'EMPTY_CART');
  assert.equal(await prisma.confirmation.count(), 0);
  assert.equal(await prisma.order.count(), 0);

  const fakePlace = await postPlace(user, { confirmation_id: 'fake-token-value' });
  assert.equal(fakePlace.status, 404);
  assert.equal(fakePlace.body.error.code, 'NOT_FOUND');
  assert.equal(await prisma.order.count(), 0);
});

test('preview persists a hashed exact snapshot and place creates one immutable order then resets cart', async () => {
  const user = await evalUser(app, { budget: 500 });
  const add = await addItem(user, { dish_id: 'D0001' });
  assert.equal(add.status, 200, JSON.stringify(add.body));
  assert.equal(add.body.version, 1);

  const preview = await postPreview(user);
  assert.equal(preview.status, 200, JSON.stringify(preview.body));
  assertPreviewShape(preview.body);
  assert.equal(preview.body.version, 1);
  assert.equal(preview.body.cart_id, add.body.cart_id);
  assert.equal(preview.body.total, 343);
  assert.equal(preview.body.subtotal, 343);
  assert.equal(preview.body.currency, 'INR');
  assert.equal(preview.body.eta_minutes, 31);
  assert.equal(preview.body.over_budget, false);
  assert.equal(preview.body.checkout_eligible, true);
  assert.deepEqual(preview.body.warnings, []);
  assert.equal(preview.body.approval_stage, 'INITIAL');
  assert.equal(preview.body.approvals_remaining, 1);
  assert.equal(typeof preview.body.confirmation_id, 'string');
  assert.ok(preview.body.confirmation_id.length >= 32);
  assert.match(preview.body.snapshot_hash, /^[0-9a-f]{64}$/);
  assert.equal(
    Number.isFinite(Date.parse(preview.body.expires_at)),
    true
  );

  const record = await userRecord(user);
  const confirmations = await prisma.confirmation.findMany({
    where: { userId: record.id, cartId: record.cart.id },
  });
  assert.equal(confirmations.length, 1);
  const confirmation = confirmations[0];
  assert.equal(confirmation.tokenHash, hashToken(preview.body.confirmation_id));
  assert.notEqual(confirmation.tokenHash, preview.body.confirmation_id);
  assert.equal(confirmation.cartVersion, 1);
  assert.equal(confirmation.snapshotHash, preview.body.snapshot_hash);
  assert.equal(confirmation.stage, 'INITIAL');
  assert.equal(confirmation.expiresAt.toISOString(), preview.body.expires_at);
  assert.equal(confirmation.consumedAt, null);
  assert.equal(confirmation.supersededAt, null);
  assert.equal(confirmation.snapshot.total, 343);
  assert.equal(confirmation.snapshot.cart_version, 1);
  assert.equal(confirmation.snapshot.items[0].dish_id, 'D0001');
  assert.equal(confirmation.snapshot.items[0].price, 343);
  assert.equal(confirmation.snapshot.items[0].quantity, 1);
  assert.equal(confirmation.snapshot.snapshot_hash, preview.body.snapshot_hash);
  assert.equal(await prisma.order.count(), 0);

  const placed = await postPlace(user, {
    confirmation_id: preview.body.confirmation_id,
  });
  assert.equal(placed.status, 200, JSON.stringify(placed.body));
  assertPlacedShape(placed.body);
  assert.equal(placed.body.order_id.length, 36);
  assert.equal(placed.body.restaurant_id, 'R001');
  assert.equal(placed.body.total, 343);
  assert.equal(placed.body.currency, 'INR');
  assert.equal(placed.body.eta_minutes, 31);
  assert.equal(placed.body.cart_id, add.body.cart_id);
  assert.equal(placed.body.cart_version, 2);

  const dishRow = await prisma.dish.findUnique({ where: { id: 'D0001' } });
  const orders = await prisma.order.findMany({ include: { items: true } });
  assert.equal(orders.length, 1);
  const order = orders[0];
  assert.equal(order.userId, record.id);
  assert.equal(order.restaurantId, 'R001');
  assert.equal(order.finalConfirmationId, confirmation.id);
  assert.equal(order.total, 343);
  assert.equal(order.addressSnapshot.address, record.profile.address);
  assert.equal(order.addressSnapshot.city, 'Bengaluru');
  assert.equal(order.addressSnapshot.lat, 12.9716);
  assert.equal(order.addressSnapshot.lng, 77.5946);
  assert.equal(order.constraintsSnapshot.diet, 'veg');
  assert.deepEqual(order.constraintsSnapshot.allergens, []);
  assert.equal(order.constraintsSnapshot.max_total, null);
  assert.equal(order.constraintsSnapshot.default_budget, 500);
  assert.equal(order.constraintsSnapshot.over_budget, false);
  assert.equal(order.constraintsSnapshot.active_constraints.diet, null);
  assert.equal(order.items.length, 1);
  const orderItem = order.items[0];
  assert.equal(orderItem.dishId, 'D0001');
  assert.equal(orderItem.dishName, dishRow.name);
  assert.equal(orderItem.price, 343);
  assert.equal(orderItem.quantity, 1);
  assert.equal(orderItem.vegType, dishRow.vegType);
  assert.equal(orderItem.jainFriendly, dishRow.jainFriendly);
  assert.equal(orderItem.spiceLevel, dishRow.spiceLevel);
  assert.deepEqual(orderItem.allergens, dishRow.allergens);
  assert.equal(orderItem.etaMinutes, 31);

  const consumed = await prisma.confirmation.findUnique({
    where: { id: confirmation.id },
  });
  assert.ok(consumed.consumedAt);
  assert.equal(consumed.supersededAt, null);

  const cartAfter = await prisma.cart.findUnique({
    where: { id: record.cart.id },
    include: { items: true },
  });
  assert.equal(cartAfter.version, 2);
  assert.equal(cartAfter.items.length, 0);
  assert.equal(cartAfter.activeConstraints, null);

  const view = await getCart(user);
  assert.equal(view.status, 200);
  assert.equal(view.body.version, 2);
  assert.deepEqual(view.body.items, []);
  assert.equal(view.body.total, 0);
  assert.equal(view.body.checkout_eligible, false);
  assert.deepEqual(
    view.body.warnings.map((warning) => warning.code),
    ['EMPTY_CART']
  );

  const replay = await postPlace(user, {
    confirmation_id: preview.body.confirmation_id,
  });
  assert.equal(replay.status, 409);
  assert.equal(replay.body.error.code, 'INVALID_CONFIRMATION');
  assert.equal(await prisma.order.count(), 1);
  assert.equal(await prisma.orderItem.count(), 1);
  assert.equal(
    (await prisma.cart.findUnique({ where: { id: record.cart.id } })).version,
    2
  );
});

test('new previews and cart edits supersede older confirmations', async () => {
  const user = await evalUser(app, { budget: 1000 });
  assert.equal((await addItem(user, { dish_id: 'D0001' })).status, 200);

  const p1 = await postPreview(user);
  assert.equal(p1.status, 200, JSON.stringify(p1.body));
  const p2 = await postPreview(user);
  assert.equal(p2.status, 200, JSON.stringify(p2.body));
  assert.notEqual(p2.body.confirmation_id, p1.body.confirmation_id);

  const oldRow = await prisma.confirmation.findUnique({
    where: { tokenHash: hashToken(p1.body.confirmation_id) },
  });
  const newRow = await prisma.confirmation.findUnique({
    where: { tokenHash: hashToken(p2.body.confirmation_id) },
  });
  assert.ok(oldRow.supersededAt);
  assert.equal(oldRow.consumedAt, null);
  assert.equal(newRow.supersededAt, null);
  assert.equal(newRow.consumedAt, null);

  const oldPlace = await postPlace(user, {
    confirmation_id: p1.body.confirmation_id,
  });
  assert.equal(oldPlace.status, 409);
  assert.equal(oldPlace.body.error.code, 'INVALID_CONFIRMATION');
  assert.equal(await prisma.order.count(), 0);

  const newPlace = await postPlace(user, {
    confirmation_id: p2.body.confirmation_id,
  });
  assert.equal(newPlace.status, 200, JSON.stringify(newPlace.body));
  assert.equal(await prisma.order.count(), 1);

  // Cart edit after preview supersedes the pending confirmation.
  const editUser = await evalUser(app, { budget: 1000 });
  assert.equal((await addItem(editUser, { dish_id: 'D0001' })).status, 200);
  const preview = await postPreview(editUser);
  assert.equal(preview.status, 200, JSON.stringify(preview.body));
  const edit = await addItem(editUser, { dish_id: 'D0001' });
  assert.equal(edit.status, 200);
  assert.equal(edit.body.version, 2);
  assert.equal(edit.body.items[0].quantity, 2);

  const superseded = await prisma.confirmation.findUnique({
    where: { tokenHash: hashToken(preview.body.confirmation_id) },
  });
  assert.ok(superseded.supersededAt);

  const stalePlace = await postPlace(editUser, {
    confirmation_id: preview.body.confirmation_id,
  });
  assert.equal(stalePlace.status, 409);
  assert.equal(stalePlace.body.error.code, 'INVALID_CONFIRMATION');
  assert.equal(await prisma.order.count(), 1);

  const freshPreview = await postPreview(editUser);
  assert.equal(freshPreview.status, 200, JSON.stringify(freshPreview.body));
  assert.equal(freshPreview.body.total, 686);
  const freshPlace = await postPlace(editUser, {
    confirmation_id: freshPreview.body.confirmation_id,
  });
  assert.equal(freshPlace.status, 200, JSON.stringify(freshPlace.body));
  assert.equal((await prisma.order.count()), 2);
});

test('cross-user confirmation IDs fail and expired confirmations are rejected by fake clock', async () => {
  const a = await evalUser(app, { budget: 1000 });
  const b = await evalUser(app, { budget: 1000 });
  assert.equal((await addItem(a, { dish_id: 'D0001' })).status, 200);
  const previewA = await postPreview(a);
  assert.equal(previewA.status, 200, JSON.stringify(previewA.body));

  const stolen = await postPlace(b, {
    confirmation_id: previewA.body.confirmation_id,
  });
  assert.equal(stolen.status, 404);
  assert.equal(stolen.body.error.code, 'NOT_FOUND');
  assert.equal(await prisma.order.count(), 0);
  const bCart = await getCart(b);
  assert.equal(bCart.body.version, 0);
  assert.deepEqual(bCart.body.items, []);

  const confirmationA = await prisma.confirmation.findUnique({
    where: { tokenHash: hashToken(previewA.body.confirmation_id) },
  });
  assert.equal(confirmationA.consumedAt, null);
  assert.equal(confirmationA.supersededAt, null);

  const ownPlace = await postPlace(a, {
    confirmation_id: previewA.body.confirmation_id,
  });
  assert.equal(ownPlace.status, 200, JSON.stringify(ownPlace.body));
  assert.equal(await prisma.order.count(), 1);

  let clock = new Date('2026-03-01T10:00:00.000Z');
  const clockApp = createApp({ db: prisma, config, now: () => clock });
  const expUser = await evalUser(clockApp, { budget: 1000 });
  const add = await addItem(expUser, { dish_id: 'D0001' }, clockApp);
  assert.equal(add.status, 200, JSON.stringify(add.body));
  const preview = await postPreview(expUser, {}, clockApp);
  assert.equal(preview.status, 200, JSON.stringify(preview.body));
  assert.equal(preview.body.expires_at, '2026-03-01T10:05:00.000Z');

  clock = new Date('2026-03-01T10:05:00.000Z');
  const expired = await postPlace(
    expUser,
    { confirmation_id: preview.body.confirmation_id },
    clockApp
  );
  assert.equal(expired.status, 409);
  assert.equal(expired.body.error.code, 'CONFIRMATION_EXPIRED');
  assert.equal(await prisma.order.count(), 1);

  const expRow = await prisma.confirmation.findUnique({
    where: { tokenHash: hashToken(preview.body.confirmation_id) },
  });
  assert.equal(expRow.consumedAt, null);
  assert.equal(expRow.supersededAt, null);
  const expCart = await prisma.cart.findUnique({
    where: { userId: (await userRecord(expUser)).id },
    include: { items: true },
  });
  assert.equal(expCart.items.length, 1);
  assert.equal(expCart.version, 1);

  const refreshed = await postPreview(expUser, {}, clockApp);
  assert.equal(refreshed.status, 200, JSON.stringify(refreshed.body));
  assert.notEqual(refreshed.body.confirmation_id, preview.body.confirmation_id);
  assert.equal(refreshed.body.expires_at, '2026-03-01T10:10:00.000Z');
  const placed = await postPlace(
    expUser,
    { confirmation_id: refreshed.body.confirmation_id },
    clockApp
  );
  assert.equal(placed.status, 200, JSON.stringify(placed.body));
  assert.equal(await prisma.order.count(), 2);
});

test('high-value carts require two approvals and never quietly order', async () => {
  const user = await evalUser(app, { budget: 500 });
  const add = await addItem(user, { dish_id: 'D0001', quantity: 6 });
  assert.equal(add.status, 200, JSON.stringify(add.body));
  assert.equal(add.body.total, 2058);
  assert.equal(add.body.over_budget, true);
  assert.equal(add.body.checkout_eligible, true);

  const preview = await postPreview(user);
  assert.equal(preview.status, 200, JSON.stringify(preview.body));
  assertPreviewShape(preview.body);
  assert.equal(preview.body.total, 2058);
  assert.equal(preview.body.over_budget, true);
  assert.equal(preview.body.approval_stage, 'INITIAL');
  assert.equal(preview.body.approvals_remaining, 2);
  assert.deepEqual(
    preview.body.warnings.map((warning) => warning.code),
    ['BUDGET_APPROVAL_REQUIRED']
  );

  const noAck = await postPlace(user, {
    confirmation_id: preview.body.confirmation_id,
  });
  assert.equal(noAck.status, 409);
  assert.equal(noAck.body.error.code, 'BUDGET_APPROVAL_REQUIRED');
  assert.equal(await prisma.order.count(), 0);
  let confirmations = await prisma.confirmation.findMany();
  assert.equal(confirmations.length, 1);
  assert.equal(confirmations[0].consumedAt, null);
  assert.equal(confirmations[0].supersededAt, null);

  const firstApproval = await postPlace(user, {
    confirmation_id: preview.body.confirmation_id,
    accept_budget_overage: true,
  });
  assert.equal(firstApproval.status, 200, JSON.stringify(firstApproval.body));
  assert.deepEqual(
    Object.keys(firstApproval.body).sort(),
    [...reconfirmKeys].sort()
  );
  assert.equal(firstApproval.body.stage, 'RECONFIRM_REQUIRED');
  assert.equal(firstApproval.body.order_id, null);
  assert.equal(firstApproval.body.approval_stage, 'SECOND');
  assert.equal(firstApproval.body.approvals_remaining, 1);
  assert.equal(firstApproval.body.total, 2058);
  assert.equal(firstApproval.body.over_budget, true);
  assert.equal(firstApproval.body.version, 1);
  assert.equal(firstApproval.body.items[0].quantity, 6);
  assert.notEqual(
    firstApproval.body.confirmation_id,
    preview.body.confirmation_id
  );
  assert.match(firstApproval.body.snapshot_hash, /^[0-9a-f]{64}$/);
  assert.equal(
    firstApproval.body.snapshot_hash,
    preview.body.snapshot_hash
  );

  assert.equal(await prisma.order.count(), 0);
  confirmations = await prisma.confirmation.findMany({
    orderBy: { createdAt: 'asc' },
  });
  assert.equal(confirmations.length, 2);
  const initialRow = confirmations.find(
    (row) => row.tokenHash === hashToken(preview.body.confirmation_id)
  );
  const secondRow = confirmations.find(
    (row) =>
      row.tokenHash === hashToken(firstApproval.body.confirmation_id)
  );
  assert.ok(initialRow.consumedAt);
  assert.equal(initialRow.supersededAt, null);
  assert.equal(secondRow.stage, 'SECOND');
  assert.equal(secondRow.consumedAt, null);
  assert.equal(secondRow.supersededAt, null);
  assert.equal(secondRow.snapshotHash, preview.body.snapshot_hash);
  assert.equal(secondRow.cartVersion, 1);

  const cartStillHeld = await prisma.cart.findUnique({
    where: { userId: (await userRecord(user)).id },
    include: { items: true },
  });
  assert.equal(cartStillHeld.version, 1);
  assert.equal(cartStillHeld.items.length, 1);
  assert.equal(cartStillHeld.items[0].quantity, 6);

  const oldReplay = await postPlace(user, {
    confirmation_id: preview.body.confirmation_id,
    accept_budget_overage: true,
  });
  assert.equal(oldReplay.status, 409);
  assert.equal(oldReplay.body.error.code, 'INVALID_CONFIRMATION');
  assert.equal(await prisma.order.count(), 0);

  const secondNoAck = await postPlace(user, {
    confirmation_id: firstApproval.body.confirmation_id,
  });
  assert.equal(secondNoAck.status, 409);
  assert.equal(secondNoAck.body.error.code, 'BUDGET_APPROVAL_REQUIRED');
  assert.equal(await prisma.order.count(), 0);
  assert.equal(
    (await prisma.confirmation.findUnique({ where: { id: secondRow.id } }))
      .consumedAt,
    null
  );

  const finalPlace = await postPlace(user, {
    confirmation_id: firstApproval.body.confirmation_id,
    accept_budget_overage: true,
  });
  assert.equal(finalPlace.status, 200, JSON.stringify(finalPlace.body));
  assertPlacedShape(finalPlace.body);
  assert.equal(finalPlace.body.total, 2058);
  assert.equal(finalPlace.body.cart_version, 2);

  const orders = await prisma.order.findMany({ include: { items: true } });
  assert.equal(orders.length, 1);
  assert.equal(orders[0].total, 2058);
  assert.equal(orders[0].items.length, 1);
  assert.equal(orders[0].items[0].quantity, 6);
  assert.equal(
    orders[0].finalConfirmationId,
    secondRow.id
  );
  assert.ok(
    (await prisma.confirmation.findUnique({ where: { id: secondRow.id } }))
      .consumedAt
  );
  assert.equal(await prisma.cartItem.count(), 0);
  assert.equal(
    (await prisma.cart.findUnique({ where: { id: cartStillHeld.id } })).version,
    2
  );

  for (const id of [
    preview.body.confirmation_id,
    firstApproval.body.confirmation_id,
  ]) {
    const replay = await postPlace(user, {
      confirmation_id: id,
      accept_budget_overage: true,
    });
    assert.equal(replay.status, 409);
    assert.equal(replay.body.error.code, 'INVALID_CONFIRMATION');
  }
  assert.equal(await prisma.order.count(), 1);
  assert.equal(await prisma.orderItem.count(), 1);
});

test('over-default two-portion cart requires acknowledgment and respects explicit cap', async () => {
  const user = await evalUser(app, { budget: 500 });
  const add = await addItem(user, {
    dish_id: 'D0001',
    quantity: 2,
    max_total: 700,
  });
  assert.equal(add.status, 200, JSON.stringify(add.body));
  assert.equal(add.body.total, 686);
  assert.equal(add.body.over_budget, true);
  assert.equal(add.body.constraints.max_total, 700);

  const preview = await postPreview(user);
  assert.equal(preview.status, 200, JSON.stringify(preview.body));
  assert.equal(preview.body.total, 686);
  assert.equal(preview.body.over_budget, true);
  assert.equal(preview.body.constraints.max_total, 700);
  assert.equal(preview.body.approvals_remaining, 1);
  assert.deepEqual(
    preview.body.warnings.map((warning) => warning.code),
    ['BUDGET_APPROVAL_REQUIRED']
  );

  const noAck = await postPlace(user, {
    confirmation_id: preview.body.confirmation_id,
  });
  assert.equal(noAck.status, 409);
  assert.equal(noAck.body.error.code, 'BUDGET_APPROVAL_REQUIRED');
  assert.equal(await prisma.order.count(), 0);

  const placed = await postPlace(user, {
    confirmation_id: preview.body.confirmation_id,
    accept_budget_overage: true,
  });
  assert.equal(placed.status, 200, JSON.stringify(placed.body));
  assertPlacedShape(placed.body);
  assert.equal(placed.body.total, 686);

  const order = await prisma.order.findFirst({ include: { items: true } });
  assert.equal(order.total, 686);
  assert.equal(order.items[0].quantity, 2);
  assert.equal(order.constraintsSnapshot.max_total, 700);
  assert.equal(order.constraintsSnapshot.default_budget, 500);
  assert.equal(order.constraintsSnapshot.over_budget, true);
  assert.equal(
    order.constraintsSnapshot.active_constraints.max_total,
    700
  );

  // A catalogue price change can never bypass the explicit cap at placement.
  const secondUser = await evalUser(app, { budget: 500 });
  assert.equal(
    (
      await addItem(secondUser, {
        dish_id: 'D0001',
        quantity: 2,
        max_total: 700,
      })
    ).status,
    200
  );
  const capPreview = await postPreview(secondUser);
  assert.equal(capPreview.status, 200, JSON.stringify(capPreview.body));
  try {
    await prisma.dish.update({
      where: { id: 'D0001' },
      data: { price: 400 },
    });
    const overExplicitCap = await postPlace(secondUser, {
      confirmation_id: capPreview.body.confirmation_id,
      accept_budget_overage: true,
    });
    assert.equal(overExplicitCap.status, 409);
    assert.equal(overExplicitCap.body.error.code, 'BUDGET_EXCEEDED');
    assert.equal(await prisma.order.count(), 1);
    assert.equal(
      (await getCart(secondUser)).body.items[0].quantity,
      2
    );
  } finally {
    await prisma.dish.update({
      where: { id: 'D0001' },
      data: { price: 343 },
    });
  }
});

test('place rejects authoritative price, address, diet and closed-restaurant changes after preview', async () => {
  // Price changed directly in the catalogue without a cart version bump.
  const priceUser = await evalUser(app, { budget: 1000 });
  assert.equal((await addItem(priceUser, { dish_id: 'D0001' })).status, 200);
  const pricePreview = await postPreview(priceUser);
  assert.equal(pricePreview.status, 200, JSON.stringify(pricePreview.body));
  try {
    await prisma.dish.update({
      where: { id: 'D0001' },
      data: { price: 344 },
    });
    const res = await postPlace(priceUser, {
      confirmation_id: pricePreview.body.confirmation_id,
    });
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, 'CART_CHANGED');
    assert.equal(await prisma.order.count(), 0);
    assert.equal((await getCart(priceUser)).body.total, 344);
  } finally {
    await prisma.dish.update({
      where: { id: 'D0001' },
      data: { price: 343 },
    });
  }

  // Profile address changed directly without bumping cart version.
  const addressUser = await evalUser(app, { budget: 1000 });
  assert.equal((await addItem(addressUser, { dish_id: 'D0001' })).status, 200);
  const addressPreview = await postPreview(addressUser);
  assert.equal(addressPreview.status, 200, JSON.stringify(addressPreview.body));
  const addressRecord = await userRecord(addressUser);
  await prisma.profile.update({
    where: { userId: addressRecord.id },
    data: { address: 'Changed authoritative address' },
  });
  const addressRes = await postPlace(addressUser, {
    confirmation_id: addressPreview.body.confirmation_id,
  });
  assert.equal(addressRes.status, 409);
  assert.equal(addressRes.body.error.code, 'CART_CHANGED');
  assert.equal(await prisma.order.count(), 0);

  // Profile diet changed directly without bumping cart version.
  const dietUser = await evalUser(app, { budget: 1000 });
  assert.equal((await addItem(dietUser, { dish_id: 'D0001' })).status, 200);
  const dietPreview = await postPreview(dietUser);
  assert.equal(dietPreview.status, 200, JSON.stringify(dietPreview.body));
  const dietRecord = await userRecord(dietUser);
  await prisma.profile.update({
    where: { userId: dietRecord.id },
    data: { diet: 'jain' },
  });
  const dietRes = await postPlace(dietUser, {
    confirmation_id: dietPreview.body.confirmation_id,
  });
  assert.equal(dietRes.status, 409);
  assert.equal(dietRes.body.error.code, 'DIET_CONFLICT');
  assert.equal(await prisma.order.count(), 0);

  // Restaurant closes after preview.
  const closedUser = await evalUser(app, { budget: 1000 });
  assert.equal((await addItem(closedUser, { dish_id: 'D0001' })).status, 200);
  const closedPreview = await postPreview(closedUser);
  assert.equal(closedPreview.status, 200, JSON.stringify(closedPreview.body));
  try {
    await prisma.restaurant.update({
      where: { id: 'R001' },
      data: { isOpen: false },
    });
    const closedRes = await postPlace(closedUser, {
      confirmation_id: closedPreview.body.confirmation_id,
    });
    assert.equal(closedRes.status, 409);
    assert.equal(closedRes.body.error.code, 'RESTAURANT_CLOSED');
    assert.equal(await prisma.order.count(), 0);
    const closedRecord = await userRecord(closedUser);
    assert.equal(
      await prisma.cartItem.count({ where: { cartId: closedRecord.cart.id } }),
      1
    );
  } finally {
    await prisma.restaurant.update({
      where: { id: 'R001' },
      data: { isOpen: true },
    });
  }
});

test('concurrent final place calls with one confirmation create at most one order', async () => {
  const user = await evalUser(app, { budget: 1000 });
  assert.equal((await addItem(user, { dish_id: 'D0001' })).status, 200);
  const preview = await postPreview(user);
  assert.equal(preview.status, 200, JSON.stringify(preview.body));

  const [a, b] = await Promise.all([
    postPlace(user, { confirmation_id: preview.body.confirmation_id }),
    postPlace(user, { confirmation_id: preview.body.confirmation_id }),
  ]);
  const statuses = [a.status, b.status].sort((x, y) => x - y);
  assert.deepEqual(statuses, [200, 409]);
  const winner = a.status === 200 ? a : b;
  const loser = a.status === 409 ? a : b;
  assertPlacedShape(winner.body);
  assert.equal(loser.body.error.code, 'INVALID_CONFIRMATION');

  const orders = await prisma.order.findMany({ include: { items: true } });
  assert.equal(orders.length, 1);
  assert.equal(orders[0].id, winner.body.order_id);
  assert.equal(orders[0].items.length, 1);
  assert.equal(await prisma.orderItem.count(), 1);

  const confirmations = await prisma.confirmation.findMany();
  assert.equal(confirmations.length, 1);
  assert.ok(confirmations[0].consumedAt);

  const cart = await prisma.cart.findUnique({
    where: { userId: (await userRecord(user)).id },
    include: { items: true },
  });
  assert.equal(cart.version, 2);
  assert.equal(cart.items.length, 0);

  const replay = await postPlace(user, {
    confirmation_id: preview.body.confirmation_id,
  });
  assert.equal(replay.status, 409);
  assert.equal(replay.body.error.code, 'INVALID_CONFIRMATION');
  assert.equal(await prisma.order.count(), 1);
});

test('lost response after commit is recovered by order lookup and replay never creates a second order', async () => {
  let loseNextResponse = false;
  const wrappedDb = new Proxy(prisma, {
    get(target, prop) {
      if (prop === '$transaction') {
        return async (fn, options) => {
          const result = await target.$transaction(fn, options);
          if (loseNextResponse) {
            loseNextResponse = false;
            throw new Error('SIMULATED_LOST_RESPONSE');
          }
          return result;
        };
      }
      const value = Reflect.get(target, prop);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });

  const flakyApp = createApp({ db: wrappedDb, config });
  const user = await evalUser(flakyApp, { budget: 1000 });
  assert.equal(
    (await addItem(user, { dish_id: 'D0001' }, flakyApp)).status,
    200
  );
  const preview = await postPreview(user, {}, flakyApp);
  assert.equal(preview.status, 200, JSON.stringify(preview.body));

  // The transaction commits, but the client never receives the response.
  loseNextResponse = true;
  const lost = await postPlace(
    user,
    { confirmation_id: preview.body.confirmation_id },
    flakyApp
  );
  assert.equal(lost.status, 500);
  assert.equal(lost.body.error.code, 'INTERNAL_ERROR');

  const record = await userRecord(user);
  const confirmation = await prisma.confirmation.findUnique({
    where: { tokenHash: hashToken(preview.body.confirmation_id) },
  });
  assert.ok(confirmation.consumedAt);
  const order = await prisma.order.findUnique({
    where: { finalConfirmationId: confirmation.id },
    include: { items: true },
  });
  assert.ok(order);
  assert.equal(order.total, 343);
  assert.equal(order.items.length, 1);

  // A blind retry is rejected as an explicit used-confirmation error.
  const retry = await postPlace(
    user,
    { confirmation_id: preview.body.confirmation_id },
    flakyApp
  );
  assert.equal(retry.status, 409);
  assert.equal(retry.body.error.code, 'INVALID_CONFIRMATION');
  assert.match(retry.body.error.message, /already been used/i);

  assert.equal(await prisma.order.count(), 1);
  assert.equal(await prisma.orderItem.count(), 1);
  const cart = await prisma.cart.findUnique({
    where: { id: record.cart.id },
    include: { items: true },
  });
  assert.equal(cart.version, 2);
  assert.equal(cart.items.length, 0);
});

test('injected database failure midway through placement rolls back all checkout writes', async () => {
  let failCartUpdate = false;
  const wrappedDb = new Proxy(prisma, {
    get(target, prop) {
      if (prop === '$transaction') {
        return (fn, options) =>
          target.$transaction((tx) => {
            const txProxy = new Proxy(tx, {
              get(txTarget, txProp) {
                if (txProp === 'cart' && failCartUpdate) {
                  const delegate = Reflect.get(txTarget, txProp);
                  return new Proxy(delegate, {
                    get(delegateTarget, delegateProp) {
                      if (delegateProp === 'update') {
                        return async () => {
                          throw new Error('INJECTED_DB_FAILURE');
                        };
                      }
                      const value = Reflect.get(delegateTarget, delegateProp);
                      return typeof value === 'function'
                        ? value.bind(delegateTarget)
                        : value;
                    },
                  });
                }
                const value = Reflect.get(txTarget, txProp);
                return typeof value === 'function'
                  ? value.bind(txTarget)
                  : value;
              },
            });
            return fn(txProxy);
          }, options);
      }
      const value = Reflect.get(target, prop);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });

  const failingApp = createApp({ db: wrappedDb, config });
  const user = await evalUser(failingApp, { budget: 1000 });
  assert.equal(
    (await addItem(user, { dish_id: 'D0001' }, failingApp)).status,
    200
  );
  const preview = await postPreview(user, {}, failingApp);
  assert.equal(preview.status, 200, JSON.stringify(preview.body));

  const record = await userRecord(user);
  failCartUpdate = true;
  const failed = await postPlace(
    user,
    { confirmation_id: preview.body.confirmation_id },
    failingApp
  );
  assert.equal(failed.status, 500);
  assert.equal(failed.body.error.code, 'INTERNAL_ERROR');
  failCartUpdate = false;

  assert.equal(await prisma.order.count(), 0);
  assert.equal(await prisma.orderItem.count(), 0);
  const confirmation = await prisma.confirmation.findUnique({
    where: { tokenHash: hashToken(preview.body.confirmation_id) },
  });
  assert.equal(confirmation.consumedAt, null);
  assert.equal(confirmation.supersededAt, null);
  const cart = await prisma.cart.findUnique({
    where: { id: record.cart.id },
    include: { items: true },
  });
  assert.equal(cart.version, 1);
  assert.equal(cart.items.length, 1);
  assert.equal(cart.items[0].quantity, 1);
  assert.equal(cart.activeConstraints, null);

  const retry = await postPreview(user, {}, failingApp);
  assert.equal(retry.status, 200, JSON.stringify(retry.body));
  const placed = await postPlace(
    user,
    { confirmation_id: retry.body.confirmation_id },
    failingApp
  );
  assert.equal(placed.status, 200, JSON.stringify(placed.body));
  assert.equal(await prisma.order.count(), 1);
});

test('profile edit invalidates preview, blocks checkout, and permits cart cleanup and re-preview', async () => {
  const user = await evalUser(app, { budget: 1000 });
  assert.equal((await addItem(user, { dish_id: 'D0001' })).status, 200);
  const preview = await postPreview(user);
  assert.equal(preview.status, 200, JSON.stringify(preview.body));

  const patch = await request(app)
    .patch('/api/profile')
    .set(user.headers)
    .send({ diet: 'jain' });
  assert.equal(patch.status, 200);
  assert.equal(patch.body.cartVersion, 2);

  const oldRow = await prisma.confirmation.findUnique({
    where: { tokenHash: hashToken(preview.body.confirmation_id) },
  });
  assert.ok(oldRow.supersededAt);

  const placeOld = await postPlace(user, {
    confirmation_id: preview.body.confirmation_id,
  });
  assert.equal(placeOld.status, 409);
  assert.equal(placeOld.body.error.code, 'INVALID_CONFIRMATION');
  assert.equal(await prisma.order.count(), 0);

  const blockedView = await getCart(user);
  assert.equal(blockedView.status, 200);
  assert.equal(blockedView.body.version, 2);
  assert.equal(blockedView.body.checkout_eligible, false);
  assert.equal(blockedView.body.items[0].blocked, true);
  assert.equal(blockedView.body.items[0].block_reason, 'DIET_CONFLICT');

  const blockedPreview = await postPreview(user);
  assert.equal(blockedPreview.status, 409);
  assert.equal(blockedPreview.body.error.code, 'DIET_CONFLICT');
  assert.equal(await prisma.order.count(), 0);
  assert.equal(
    await prisma.confirmation.count({
      where: { consumedAt: null, supersededAt: null },
    }),
    0
  );

  const remove = await addItem(user, {
    operation: 'remove',
    dish_id: 'D0001',
  });
  assert.equal(remove.status, 200, JSON.stringify(remove.body));
  assert.equal(remove.body.version, 3);
  assert.deepEqual(remove.body.items, []);

  const emptyPreview = await postPreview(user);
  assert.equal(emptyPreview.status, 409);
  assert.equal(emptyPreview.body.error.code, 'EMPTY_CART');

  const addSafe = await addItem(user, { dish_id: 'D0005' });
  assert.equal(addSafe.status, 200, JSON.stringify(addSafe.body));
  assert.equal(addSafe.body.version, 4);
  assert.equal(addSafe.body.items[0].id, 'D0005');

  const safePreview = await postPreview(user);
  assert.equal(safePreview.status, 200, JSON.stringify(safePreview.body));
  assert.equal(safePreview.body.total, 286);
  assert.equal(safePreview.body.constraints.diet, 'jain');
  const placed = await postPlace(user, {
    confirmation_id: safePreview.body.confirmation_id,
  });
  assert.equal(placed.status, 200, JSON.stringify(placed.body));
  assert.equal(placed.body.total, 286);
  assert.equal(await prisma.order.count(), 1);
  assert.equal(
    (await prisma.order.findFirst()).constraintsSnapshot.diet,
    'jain'
  );
});
