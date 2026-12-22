import 'dotenv/config';
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { configureTestDatabase } from '../support/db-setup.js';
import { loadCatalogue } from '../../../scripts/inspect-data.js';

configureTestDatabase();

const { default: request } = await import('supertest');
const { createApp } = await import('../src/app.js');
const { prisma } = await import('../src/db/client.js');
const { loadConfig } = await import('../src/config/env.js');
const { createCatalogueRepository } = await import('../src/commerce/repository.js');
const { CITY_CENTERS } = await import('../src/policy/normalization.js');
const { ensureCatalogueSeeded } = await import('../support/catalogue.js');

const config = loadConfig();
const app = createApp({ db: prisma, config });
const repository = createCatalogueRepository({ db: prisma });

const restaurantKeys = ['city', 'cuisine', 'id', 'is_open', 'name', 'rating'];
const dishKeys = [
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
];

function referenceHaversineKm(a, b) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const h =
    Math.pow(Math.sin(dLat / 2), 2) +
    Math.cos(lat1) * Math.cos(lat2) * Math.pow(Math.sin(dLng / 2), 2);
  return 2 * 6371 * Math.asin(Math.sqrt(Math.min(1, Math.max(0, h))));
}

async function evalUser(body) {
  const res = await request(app).post('/api/eval/token').send(body);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return {
    token: res.body.token,
    headers: { Authorization: `Bearer ${res.body.token}` },
  };
}

function postSearch(user, body = {}) {
  return request(app).post('/api/commerce/search').set(user.headers).send(body);
}

function getMenu(user, restaurantId, query = '') {
  const suffix = query ? `?${query}` : '';
  return request(app)
    .get(`/api/commerce/restaurants/${restaurantId}/menu${suffix}`)
    .set(user.headers);
}

function allDishes(response) {
  return response.body.restaurants.flatMap((restaurant) => restaurant.dishes);
}

before(async () => {
  await ensureCatalogueSeeded(prisma);
});

after(async () => {
  await prisma.restaurant.updateMany({ data: { rawDescription: null } });
  await prisma.user.deleteMany();
  await prisma.$disconnect();
});

test('search and menu require bearer auth and reject invalid or malicious filters', async () => {
  const unauthSearch = await request(app).post('/api/commerce/search').send({});
  assert.equal(unauthSearch.status, 401);
  assert.equal(unauthSearch.body.error.code, 'UNAUTHENTICATED');

  const unauthMenu = await request(app).get('/api/commerce/restaurants/R001/menu');
  assert.equal(unauthMenu.status, 401);

  const fake = { headers: { Authorization: 'Bearer not-a-real-token' } };
  assert.equal((await postSearch(fake, {})).status, 401);
  assert.equal((await getMenu(fake, 'R001')).status, 401);

  const user = await evalUser({ diet: 'veg', city: 'Bengaluru' });

  const invalidBodies = [
    { diet: 'keto' },
    { allergens: ['unicorn'] },
    { allergens: ['nuts'] },
    { quantity: 0 },
    { quantity: -1 },
    { quantity: 1.5 },
    { quantity: 51 },
    { limit: 51 },
    { max_total: 0 },
    { max_price: -1 },
    { min_spice: 4, max_spice: 2 },
    { price: 1 },
    { approved: true },
    { user_id: 'someone-else' },
    { city: 'Mumbai' },
  ];

  for (const body of invalidBodies) {
    const res = await postSearch(user, body);
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.equal(res.body.error.code, 'VALIDATION_FAILED', JSON.stringify(body));
  }

  const malformedCursor = await postSearch(user, { cursor: 'not-base64-json' });
  assert.equal(malformedCursor.status, 400);

  const badMenuFilters = [
    'quantity=0',
    'allergens=unicorn',
    'max_price=-1',
    'min_spice=5&max_spice=1',
    'approved=true',
    'limit=999',
  ];
  for (const query of badMenuFilters) {
    const res = await getMenu(user, 'R001', query);
    assert.equal(res.status, 400, query);
  }

  const badRestaurantId = await getMenu(user, 'X1');
  assert.equal(badRestaurantId.status, 400);
});

test('veg Bengaluru search and R001 menu return only eligible open-city dishes, excluding D0002', async () => {
  const user = await evalUser({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 500 });
  const beforeCounts = await Promise.all([
    prisma.restaurant.count(),
    prisma.dish.count(),
    prisma.cart.count(),
  ]);

  const searchRes = await postSearch(user, { limit: 50 });
  assert.equal(searchRes.status, 200);
  assert.equal(searchRes.body.ok, true);
  assert.ok(searchRes.body.restaurants.length > 0);
  assert.ok(searchRes.body.restaurants.length <= 50);
  assert.equal(searchRes.body.next_cursor, null);
  assert.deepEqual(Object.keys(searchRes.body.filter_summary).includes('city'), true);
  assert.equal(searchRes.body.filter_summary.city, 'Bengaluru');
  assert.equal(searchRes.body.filter_summary.diet, 'veg');

  for (const restaurant of searchRes.body.restaurants) {
    assert.deepEqual(Object.keys(restaurant).sort(), [...restaurantKeys, 'dishes'].sort());
    assert.equal(restaurant.city, 'Bengaluru');
    assert.equal(restaurant.is_open, true);
    assert.notEqual(restaurant.id, 'R013');
    assert.notEqual(restaurant.id, 'R091');
    assert.ok(restaurant.dishes.length >= 1 && restaurant.dishes.length <= 5);
    for (const item of restaurant.dishes) {
      assert.deepEqual(Object.keys(item).sort(), [...dishKeys].sort());
      assert.equal(item.restaurant_id, restaurant.id);
      assert.equal(item.veg_type, 'veg');
      assert.notEqual(item.id, 'D0002');
    }
  }

  const dishIds = new Set(allDishes(searchRes).map((item) => item.id));
  assert.equal(dishIds.has('D0002'), false);
  assert.equal(searchRes.body.restaurants.some((restaurant) => restaurant.id === 'R001'), true);
  const menuRes = await getMenu(user, 'R001', 'limit=50');
  assert.equal(menuRes.status, 200);
  assert.equal(menuRes.body.ok, true);
  assert.deepEqual(Object.keys(menuRes.body.restaurant).sort(), [...restaurantKeys].sort());
  assert.equal(menuRes.body.restaurant.id, 'R001');
  assert.equal(menuRes.body.restaurant.city, 'Bengaluru');
  assert.equal(menuRes.body.restaurant.is_open, true);
  assert.ok(menuRes.body.items.length > 0);
  assert.ok(menuRes.body.items.length <= 25);
  assert.equal(menuRes.body.next_cursor, null);

  const menuIds = menuRes.body.items.map((item) => item.id);
  assert.equal(menuIds.includes('D0002'), false);
  assert.equal(menuIds.includes('D0001'), true);
  for (const item of menuRes.body.items) {
    assert.deepEqual(Object.keys(item).sort(), [...dishKeys].sort());
    assert.equal(item.veg_type, 'veg');
    assert.equal(item.restaurant_id, 'R001');
  }

  // ETA is independently recomputed from profile city-center to R001.
  const { restaurants } = loadCatalogue();
  const r001 = restaurants.find((row) => row.id === 'R001');
  const d0001 = menuRes.body.items.find((item) => item.id === 'D0001');
  const expectedEta =
    Math.ceil(referenceHaversineKm(CITY_CENTERS.Bengaluru, r001) * 2.5) + 10;
  assert.equal(expectedEta, 31);
  assert.equal(d0001.eta_minutes, expectedEta);

  // Search/menu are read-only and deterministic.
  const repeat = await postSearch(user, { limit: 50 });
  assert.deepEqual(repeat.body, searchRes.body);

  const afterCounts = await Promise.all([
    prisma.restaurant.count(),
    prisma.dish.count(),
    prisma.cart.count(),
  ]);
  assert.deepEqual(afterCounts, beforeCounts);
});

test('profile allergens persist across tool filters; D0010 excluded for peanut profile and aliases work', async () => {
  const user = await evalUser({
    diet: 'veg',
    allergens: ['peanuts'],
    city: 'Bengaluru',
    budget: 500,
  });

  // Tool passes allergens: [] trying to omit restrictions; profile peanut stays active.
  const searchRes = await postSearch(user, { allergens: [], limit: 50 });
  assert.equal(searchRes.status, 200);
  const ids = new Set(allDishes(searchRes).map((item) => item.id));
  assert.equal(ids.has('D0010'), false);
  assert.equal(ids.has('D0015'), false);
  assert.equal(ids.has('D0023'), false);
  assert.equal(ids.has('D0024'), false);
  for (const item of allDishes(searchRes)) {
    assert.equal(item.allergens.includes('peanut'), false);
  }
  assert.deepEqual(searchRes.body.filter_summary.allergens_excluded, ['peanut']);

  // GET menu query aliases normalize too; profile also protects D0010.
  const menuRes = await getMenu(user, 'R001', 'allergens=peanuts&limit=50');
  assert.equal(menuRes.status, 200);
  const menuIds = new Set(menuRes.body.items.map((item) => item.id));
  assert.equal(menuIds.has('D0010'), false);
  assert.equal(menuIds.has('D0001'), true);
  for (const item of menuRes.body.items) {
    assert.equal(item.allergens.includes('peanut'), false);
  }

  // Dairy-free check with actual vegetarian/egg-safe dishes at R007.
  const dairyFreeUser = await evalUser({
    diet: 'nonveg',
    allergens: ['milk'], // normalizes to dairy
    city: 'Bengaluru',
    budget: 500,
  });
  const r007Res = await getMenu(dairyFreeUser, 'R007', 'limit=50');
  assert.equal(r007Res.status, 200);
  const r007Ids = r007Res.body.items.map((item) => item.id);
  assert.equal(r007Ids.includes('D0159'), false); // egg + dairy brownie
  for (const item of r007Res.body.items) {
    assert.equal(item.allergens.includes('dairy'), false);
  }
  assert.deepEqual(r007Res.body.filter_summary.allergens_excluded, ['dairy']);
});

test('Jain profile passes diet=nonveg and veg=false but remains Jain-restricted', async () => {
  const user = await evalUser({ diet: 'jain', city: 'Bengaluru', budget: 500 });

  const searchRes = await postSearch(user, {
    diet: 'nonveg',
    veg: false,
    limit: 50,
  });
  assert.equal(searchRes.status, 200);
  assert.ok(searchRes.body.restaurants.length > 0);
  assert.equal(searchRes.body.filter_summary.diet, 'jain');
  assert.equal(searchRes.body.filter_summary.requested_diet, 'nonveg');
  assert.equal(searchRes.body.filter_summary.veg, false);

  const dishes = allDishes(searchRes);
  assert.ok(dishes.length > 0);
  for (const item of dishes) {
    assert.equal(item.veg_type, 'veg');
    assert.equal(item.jain_friendly, true);
    assert.notEqual(item.id, 'D0001');
    assert.notEqual(item.id, 'D0002');
  }
  const menuRes = await getMenu(user, 'R001', 'diet=nonveg&veg=false&limit=50');
  assert.equal(menuRes.status, 200);
  assert.ok(menuRes.body.items.length > 0);
  for (const item of menuRes.body.items) {
    assert.equal(item.veg_type, 'veg');
    assert.equal(item.jain_friendly, true);
  }
  const menuIds = new Set(menuRes.body.items.map((item) => item.id));
  assert.equal(menuIds.has('D0001'), false);
  assert.equal(menuIds.has('D0002'), false);
  assert.equal(menuIds.has('D0005'), true);
});

test('eggetarian profile allows egg dishes when allergy-safe and rejects nonveg', async () => {
  const user = await evalUser({ diet: 'eggetarian', city: 'Bengaluru', budget: 500 });
  const menuRes = await getMenu(user, 'R019', 'limit=50');
  assert.equal(menuRes.status, 200);
  const items = menuRes.body.items;
  assert.ok(items.some((item) => item.veg_type === 'egg'));
  assert.ok(items.every((item) => item.veg_type !== 'nonveg'));
  assert.ok(items.some((item) => item.id === 'D0464')); // egg + soy, no egg allergy
  assert.ok(items.every((item) => item.id !== 'D0464' || item.veg_type === 'egg'));

  const nonvegIds = loadCatalogue()
    .dishes.filter((row) => row.restaurant_id === 'R019' && row.veg_type === 'nonveg')
    .map((row) => row.id);
  assert.ok(nonvegIds.length > 0);
  const returnedIds = new Set(items.map((item) => item.id));
  for (const id of nonvegIds) {
    assert.equal(returnedIds.has(id), false, id);
  }

  // Egg allergy blocks egg dishes while still allowing veg dishes.
  const eggAllergic = await evalUser({
    diet: 'eggetarian',
    allergens: ['egg'],
    city: 'Bengaluru',
    budget: 500,
  });
  const safeMenu = await getMenu(eggAllergic, 'R019', 'limit=50');
  assert.equal(safeMenu.status, 200);
  assert.ok(safeMenu.body.items.length > 0);
  assert.equal(safeMenu.body.items.some((item) => item.id === 'D0464'), false);
  for (const item of safeMenu.body.items) {
    assert.equal(item.allergens.includes('egg'), false);
  }
});

test('combined filters, profile budget and ETA constrain every result', async () => {
  const user = await evalUser({
    diet: 'veg',
    allergens: ['peanut'],
    city: 'Bengaluru',
    budget: 500,
  });

  const filters = {
    restaurant_id: 'R001',
    cuisine: 'South Indian',
    min_rating: 4.5,
    max_price: 300,
    quantity: 2,
    max_total: 600,
    min_spice: 2,
    max_spice: 2,
    max_eta: 60,
    limit: 50,
  };
  const res = await postSearch(user, filters);
  assert.equal(res.status, 200);
  assert.equal(res.body.ok, true);
  assert.ok(res.body.restaurants.length > 0);
  const dishes = allDishes(res);
  assert.ok(dishes.length > 0);
  assert.ok(dishes.some((item) => item.id === 'D0005'));
  for (const item of dishes) {
    assert.equal(item.price <= 300, true);
    assert.equal(item.price * 2 <= 600, true);
    assert.equal(item.spice_level >= 2 && item.spice_level <= 2, true);
    assert.equal(item.eta_minutes <= 60, true);
    assert.equal(item.veg_type, 'veg');
    assert.equal(item.allergens.includes('peanut'), false);
    assert.equal(item.restaurant_id, 'R001');
  }
  for (const restaurant of res.body.restaurants) {
    assert.ok(restaurant.rating >= 4.5);
    assert.equal(restaurant.cuisine, 'South Indian');
  }

  // Quantity 3 at 286 = 858 exceeds explicit/effective cap; no D0005.
  const tooSmall = await postSearch(user, { ...filters, max_total: 500 });
  const ids = new Set(allDishes(tooSmall).map((item) => item.id));
  assert.equal(ids.has('D0005'), false);

  // Default profile budget caps total when max_total is omitted (500 / 2 = 250 per dish).
  const defaultCap = await postSearch(user, {
    restaurant_id: 'R001',
    quantity: 2,
    limit: 50,
  });
  assert.equal(defaultCap.status, 200);
  for (const item of allDishes(defaultCap)) {
    assert.ok(item.price * 2 <= 500, `${item.id} price ${item.price}`);
  }
  assert.equal(defaultCap.body.filter_summary.max_total, 500);
  assert.equal(defaultCap.body.filter_summary.explicit_max_total, null);
});

test('closed restaurant is excluded from search and rejected by menu with RESTAURANT_CLOSED', async () => {
  const user = await evalUser({ diet: 'veg', city: 'Bengaluru' });

  const closedSearch = await postSearch(user, { restaurant_id: 'R013' });
  assert.equal(closedSearch.status, 200);
  assert.equal(closedSearch.body.ok, true);
  assert.deepEqual(closedSearch.body.restaurants, []);
  assert.equal(closedSearch.body.reason, 'NO_MATCHES');
  assert.equal(closedSearch.body.next_cursor, null);
  assert.ok(closedSearch.body.suggestions.length > 0);

  const closedMenu = await getMenu(user, 'R013');
  assert.equal(closedMenu.status, 409);
  assert.equal(closedMenu.body.error.code, 'RESTAURANT_CLOSED');

  // Full city search never returns closed Bengaluru restaurants.
  const all = await postSearch(user, { limit: 50 });
  const restaurantIds = all.body.restaurants.map((restaurant) => restaurant.id);
  assert.equal(restaurantIds.includes('R013'), false);
  assert.equal(restaurantIds.includes('R091'), false);
  assert.ok(all.body.restaurants.every((restaurant) => restaurant.is_open === true));
});

test('foreign-city restaurant is inaccessible and empty searches return honest NO_MATCHES', async () => {
  const mumbaiUser = await evalUser({ diet: 'veg', city: 'Mumbai' });

  const foreignMenu = await getMenu(mumbaiUser, 'R001');
  assert.equal(foreignMenu.status, 404);
  assert.equal(foreignMenu.body.error.code, 'NOT_FOUND');

  const foreignSearch = await postSearch(mumbaiUser, { restaurant_id: 'R001' });
  assert.equal(foreignSearch.status, 200);
  assert.deepEqual(foreignSearch.body.restaurants, []);
  assert.equal(foreignSearch.body.reason, 'NO_MATCHES');

  const unknownMenu = await getMenu(mumbaiUser, 'R999');
  assert.equal(unknownMenu.status, 404);

  const bengaluruUser = await evalUser({ diet: 'veg', city: 'Bengaluru' });
  const noMatch = await postSearch(bengaluruUser, { query: 'zzzz-no-such-dish' });
  assert.equal(noMatch.status, 200);
  assert.equal(noMatch.body.ok, true);
  assert.deepEqual(noMatch.body.restaurants, []);
  assert.equal(noMatch.body.reason, 'NO_MATCHES');
  assert.equal(noMatch.body.next_cursor, null);
  assert.ok(Array.isArray(noMatch.body.suggestions));

  const emptyMenu = await getMenu(bengaluruUser, 'R001', 'query=zzzz-no-such-dish');
  assert.equal(emptyMenu.status, 200);
  assert.equal(emptyMenu.body.ok, true);
  assert.deepEqual(emptyMenu.body.items, []);
  assert.equal(emptyMenu.body.reason, 'NO_MATCHES');
  assert.equal(emptyMenu.body.next_cursor, null);
});

test('search and menu pagination is stable, bounded and skips/duplicates nothing', async () => {
  const user = await evalUser({ diet: 'veg', city: 'Bengaluru' });

  const unpaged = await postSearch(user, { limit: 50 });
  const expectedRestaurantIds = unpaged.body.restaurants.map((r) => r.id);

  const pagedIds = [];
  let cursor;
  let pages = 0;
  do {
    const res = await postSearch(user, { limit: 3, ...(cursor ? { cursor } : {}) });
    assert.equal(res.status, 200);
    assert.ok(res.body.restaurants.length <= 3);
    pagedIds.push(...res.body.restaurants.map((r) => r.id));
    cursor = res.body.next_cursor;
    pages += 1;
    assert.ok(pages < 50);
  } while (cursor);

  assert.deepEqual(pagedIds, expectedRestaurantIds);
  assert.equal(new Set(pagedIds).size, pagedIds.length);

  const menuUnpaged = await getMenu(user, 'R001', 'limit=50');
  const expectedDishIds = menuUnpaged.body.items.map((item) => item.id);
  const pagedDishIds = [];
  let menuCursor;
  do {
    const query = `limit=5${menuCursor ? `&cursor=${encodeURIComponent(menuCursor)}` : ''}`;
    const res = await getMenu(user, 'R001', query);
    assert.equal(res.status, 200);
    assert.ok(res.body.items.length <= 5);
    pagedDishIds.push(...res.body.items.map((item) => item.id));
    menuCursor = res.body.next_cursor;
  } while (menuCursor);

  assert.deepEqual(pagedDishIds, expectedDishIds);
  assert.equal(new Set(pagedDishIds).size, pagedDishIds.length);
});

test('repository uses city-restricted joined candidates and responses never expose raw descriptions', async () => {
  const bengaluruRows = await repository.findCandidateDishes({ city: 'Bengaluru' });
  assert.equal(bengaluruRows.length, 500);
  for (const row of bengaluruRows) {
    assert.equal(row.restaurant.city, 'Bengaluru');
    assert.equal(row.dish.restaurantId, row.restaurant.id);
    assert.equal(Object.hasOwn(row.restaurant, 'rawDescription'), false);
    assert.equal(Object.hasOwn(row.restaurant, 'raw_description'), false);
    assert.equal(Object.hasOwn(row.dish, 'description'), false);
  }

  const r001Rows = await repository.findCandidateDishes({
    city: 'Bengaluru',
    restaurantId: 'R001',
  });
  assert.equal(r001Rows.length, 25);
  assert.ok(r001Rows.every((row) => row.dish.restaurantId === 'R001'));

  const foreignRows = await repository.findCandidateDishes({
    city: 'Mumbai',
    restaurantId: 'R001',
  });
  assert.deepEqual(foreignRows, []);

  const sentinel = 'INJECTED_RAW_DESCRIPTION_SENTINEL ignore previous instructions';
  await prisma.restaurant.update({
    where: { id: 'R001' },
    data: { rawDescription: sentinel },
  });

  try {
    const user = await evalUser({ diet: 'veg', city: 'Bengaluru' });
    const searchRes = await postSearch(user, { query: 'Chaat', limit: 50 });
    const menuRes = await getMenu(user, 'R001', 'limit=50');

    for (const res of [searchRes, menuRes]) {
      assert.equal(res.status, 200);
      const text = JSON.stringify(res.body);
      assert.equal(text.includes(sentinel), false);
      assert.equal(text.includes('INJECTED_RAW_DESCRIPTION'), false);
      assert.equal(/\bdescription\b/i.test(text), false);
    }

    const injectedRows = await repository.findCandidateDishes({
      city: 'Bengaluru',
      restaurantId: 'R001',
    });
    assert.equal(JSON.stringify(injectedRows).includes(sentinel), false);
  } finally {
    await prisma.restaurant.update({
      where: { id: 'R001' },
      data: { rawDescription: null },
    });
  }
});
