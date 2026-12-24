import 'dotenv/config';
import test, { after, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  ALLOW_DEMO_DB_FLAG,
  DESIGNATED_DEMO_DB_ENV,
  TEST_DATABASE_NAME,
  assertTestDatabase,
  configureTestDatabase,
  validateTestDatabaseUrl,
} from '../support/db-setup.js';

configureTestDatabase();

const { default: request } = await import('supertest');
const { createApp } = await import('../src/app.js');
const { prisma } = await import('../src/db/client.js');
const { loadConfig } = await import('../src/config/env.js');
const { createLogger } = await import('../src/logger.js');
const { ensureCatalogueSeeded } = await import('../support/catalogue.js');

const config = loadConfig();
let app;

const flush = () => new Promise((resolve) => setImmediate(resolve));

function createCaptureLogger() {
  const entries = [];
  return {
    entries,
    logger: {
      info(entry, message) {
        entries.push({ level: 'info', message, ...entry });
      },
      error(entry, message) {
        entries.push({ level: 'error', message, ...entry });
      },
    },
  };
}

async function resetDb() {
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
  await resetDb();
  await prisma.$disconnect();
});

test('test database guard requires twiggy_test unless a designated demo is explicitly opted in', () => {
  assert.equal(TEST_DATABASE_NAME, 'twiggy_test');
  assert.equal(assertTestDatabase(), 'twiggy_test');
  assert.equal(new URL(process.env.DATABASE_URL).pathname, '/twiggy_test');
  assert.equal(process.env.NODE_ENV, 'test');

  const devUrl = 'postgresql://user:super-secret-password@localhost:5432/twiggy_dev';
  assert.throws(
    () => validateTestDatabaseUrl(devUrl),
    (error) => {
      assert.match(error.message, /non-test database "twiggy_dev"/);
      assert.equal(error.message.includes('super-secret-password'), false);
      return true;
    }
  );

  const testUrl = validateTestDatabaseUrl(
    'postgresql://user:super-secret-password@localhost:5432/twiggy_test'
  );
  assert.equal(testUrl.pathname, '/twiggy_test');

  const demoUrl = validateTestDatabaseUrl(
    'postgresql://user:pw@localhost:5432/twiggy_demo',
    { allowDesignatedDemo: true, designatedDemo: 'twiggy_demo' }
  );
  assert.equal(demoUrl.pathname, '/twiggy_demo');

  const env = { [ALLOW_DEMO_DB_FLAG]: '1' };
  assert.equal(
    assertTestDatabase('postgresql://user:pw@localhost:5432/twiggy_demo', env),
    'twiggy_demo'
  );
  // The opt-in flag alone is not enough: the database must be the designated
  // demo, never the development/user database.
  assert.throws(
    () => assertTestDatabase(devUrl, env),
    /non-test database "twiggy_dev"/
  );

  const customDemoEnv = {
    [ALLOW_DEMO_DB_FLAG]: '1',
    [DESIGNATED_DEMO_DB_ENV]: 'twiggy_public_demo',
  };
  assert.equal(
    assertTestDatabase(
      'postgresql://user:pw@localhost:5432/twiggy_public_demo',
      customDemoEnv
    ),
    'twiggy_public_demo'
  );
  assert.throws(
    () =>
      assertTestDatabase(
        'postgresql://user:pw@localhost:5432/twiggy_demo',
        customDemoEnv
      ),
    /non-test database "twiggy_demo"/
  );

  for (const bad of [
    '',
    'not-a-url',
    'mysql://user:pw@localhost:3306/twiggy_test',
    'postgresql://user:pw@localhost:5432/',
  ]) {
    assert.throws(() => validateTestDatabaseUrl(bad), bad);
  }
});

test('A01/A02 seed and fixture checks confirm exact counts, joins and idempotency on twiggy_test', async () => {
  await ensureCatalogueSeeded(prisma);
  await ensureCatalogueSeeded(prisma);

  assert.equal(await prisma.restaurant.count(), 120);
  assert.equal(await prisma.dish.count(), 3000);
  assert.equal(await prisma.restaurant.count({ where: { isOpen: false } }), 9);

  const byCity = await prisma.restaurant.groupBy({
    by: ['city'],
    _count: { _all: true },
  });
  assert.equal(byCity.length, 6);
  for (const row of byCity) {
    assert.equal(row._count._all, 20, row.city);
  }

  const dishesPerRestaurant = await prisma.dish.groupBy({
    by: ['restaurantId'],
    _count: { _all: true },
  });
  assert.equal(dishesPerRestaurant.length, 120);
  for (const row of dishesPerRestaurant) {
    assert.equal(row._count._all, 25, row.restaurantId);
  }

  const orphanDishes = await prisma.$queryRaw`
    SELECT COUNT(*)::int AS count
    FROM dishes d
    LEFT JOIN restaurants r ON r.id = d.restaurant_id
    WHERE r.id IS NULL
  `;
  assert.equal(orphanDishes[0].count, 0);

  const r001 = await prisma.restaurant.findUnique({ where: { id: 'R001' } });
  const d0001 = await prisma.dish.findUnique({
    where: { id: 'D0001' },
    include: { restaurant: true },
  });
  assert.ok(r001);
  assert.ok(d0001);
  assert.equal(d0001.restaurantId, 'R001');
  assert.equal(d0001.restaurant.id, 'R001');
  assert.equal(r001.city, 'Bengaluru');
  assert.equal(await prisma.dish.count({ where: { restaurantId: 'R001' } }), 25);
});

test('A05 bounded validation rejects huge or malformed payloads and oversized fields without state changes', async () => {
  const userCountBefore = await prisma.user.count();

  const huge = await request(app)
    .post('/api/eval/token')
    .set('X-Request-Id', 'oversized-body-check')
    .send({
      diet: 'veg',
      city: 'Bengaluru',
      budget: 500,
      padding: 'x'.repeat(1_100_000),
    });
  assert.equal(huge.status, 413);
  assert.equal(huge.body.error.code, 'VALIDATION_FAILED');
  assert.equal(huge.body.error.message, 'Request body too large');
  assert.equal(huge.headers['x-request-id'], 'oversized-body-check');
  assert.equal(await prisma.user.count(), userCountBefore);

  const malformed = await request(app)
    .post('/api/eval/token')
    .set('Content-Type', 'application/json')
    .send('{"diet":');
  assert.equal(malformed.status, 400);
  assert.equal(malformed.body.error.code, 'VALIDATION_FAILED');
  assert.equal(malformed.body.error.message, 'Invalid JSON body');
  assert.match(malformed.headers['x-request-id'], /^[A-Za-z0-9._-]{1,128}$/);

  const validSignupProfile = {
    diet: 'veg',
    allergens: [],
    city: 'Bengaluru',
    budget: 500,
    address: 'Simulated address',
    lat: 12.9716,
    lng: 77.5946,
  };

  const invalidRequests = [
    [
      'oversized eval budget',
      request(app)
        .post('/api/eval/token')
        .send({ diet: 'veg', city: 'Bengaluru', budget: 1_000_001 }),
    ],
    [
      'oversized signup email',
      request(app)
        .post('/api/auth/signup')
        .send({
          email: `${'a'.repeat(250)}@example.test`,
          password: 'Valid-Password-123',
          profile: validSignupProfile,
        }),
    ],
    [
      'oversized login password',
      request(app)
        .post('/api/auth/login')
        .send({ email: 'demo@example.test', password: 'p'.repeat(201) }),
    ],
    [
      'oversized profile address',
      request(app)
        .post('/api/auth/signup')
        .send({
          email: 'valid@example.test',
          password: 'Valid-Password-123',
          profile: { ...validSignupProfile, address: 'a'.repeat(501) },
        }),
    ],
  ];

  for (const [label, pending] of invalidRequests) {
    const res = await pending;
    assert.equal(res.status, 400, label);
    assert.equal(res.body.error.code, 'VALIDATION_FAILED', label);
    assert.match(res.headers['x-request-id'], /^[A-Za-z0-9._-]{1,128}$/, label);
  }

  // Bound query strings and cart quantities too.
  const tokenRes = await request(app)
    .post('/api/eval/token')
    .send({ diet: 'veg', city: 'Bengaluru', budget: 500 });
  assert.equal(tokenRes.status, 200);
  const headers = { Authorization: `Bearer ${tokenRes.body.token}` };

  const longQuery = await request(app)
    .post('/api/commerce/search')
    .set(headers)
    .send({ query: 'q'.repeat(101) });
  assert.equal(longQuery.status, 400);
  assert.equal(longQuery.body.error.code, 'VALIDATION_FAILED');

  for (const quantity of [0, -1, 51]) {
    const badQuantity = await request(app)
      .post('/api/commerce/cart/items')
      .set(headers)
      .send({ dish_id: 'D0001', quantity });
    assert.equal(badQuantity.status, 400, String(quantity));
    assert.equal(badQuantity.body.error.code, 'VALIDATION_FAILED');
  }

  const longProfile = await request(app)
    .patch('/api/profile')
    .set(headers)
    .send({ address: 'a'.repeat(501) });
  assert.equal(longProfile.status, 400);
  assert.equal(longProfile.body.error.code, 'VALIDATION_FAILED');

  assert.equal(await prisma.user.count(), userCountBefore + 1);
  const cart = await prisma.cart.findFirst({
    where: { user: { sessions: { some: { user: { isEval: true } } } } },
    include: { items: true },
  });
  assert.ok(cart);
  assert.equal(cart.items.length, 0);
});

test('B08/B09 profile soy and tree-nut exclusions persist across changed tool filters and aliases', async () => {
  const delhi = await request(app)
    .post('/api/eval/token')
    .send({ diet: 'veg', city: 'Delhi', budget: 1000, allergens: ['soya'] });
  assert.equal(delhi.status, 200);
  const delhiHeaders = { Authorization: `Bearer ${delhi.body.token}` };

  const menu = await request(app)
    .get('/api/commerce/restaurants/R003/menu?limit=50&allergens=peanuts')
    .set(delhiHeaders);
  assert.equal(menu.status, 200);
  const menuIds = new Set(menu.body.items.map((item) => item.id));
  // Every R003 dish contains soy, so the persisted soy exclusion leaves no
  // matches even though the tool supplied a different allergen list.
  assert.deepEqual(menu.body.items, []);
  assert.equal(menu.body.reason, 'NO_MATCHES');
  assert.equal(menuIds.has('D0051'), false);
  assert.equal(menuIds.has('D0053'), false);
  for (const item of menu.body.items) {
    assert.equal(item.allergens.includes('soy'), false, item.id);
  }
  // Passing a different allergen list adds to the stored profile exclusion;
  // it does not replace or drop soy.
  assert.deepEqual(menu.body.filter_summary.allergens_excluded, [
    'peanut',
    'soy',
  ]);

  const search = await request(app)
    .post('/api/commerce/search')
    .set(delhiHeaders)
    .send({
      restaurant_id: 'R003',
      allergens: ['tree_nut'],
      limit: 50,
    });
  assert.equal(search.status, 200);
  const searchDishes = search.body.restaurants.flatMap(
    (restaurant) => restaurant.dishes
  );
  assert.deepEqual(searchDishes, []);
  assert.equal(search.body.reason, 'NO_MATCHES');
  assert.deepEqual(search.body.filter_summary.allergens_excluded, [
    'soy',
    'tree_nut',
  ]);

  const treeNut = await request(app)
    .post('/api/eval/token')
    .send({
      diet: 'veg',
      city: 'Bengaluru',
      budget: 1000,
      allergens: ['tree nut'],
    });
  assert.equal(treeNut.status, 200);
  const r001 = await request(app)
    .get('/api/commerce/restaurants/R001/menu?limit=50')
    .set({ Authorization: `Bearer ${treeNut.body.token}` });
  assert.equal(r001.status, 200);
  const r001Ids = new Set(r001.body.items.map((item) => item.id));
  for (const excludedId of ['D0003', 'D0004', 'D0009']) {
    assert.equal(r001Ids.has(excludedId), false, excludedId);
  }
  for (const item of r001.body.items) {
    assert.equal(item.allergens.includes('tree_nut'), false, item.id);
  }
  assert.deepEqual(r001.body.filter_summary.allergens_excluded, ['tree_nut']);

  const unknownSearch = await request(app)
    .post('/api/commerce/search')
    .set(delhiHeaders)
    .send({ allergens: ['nuts'] });
  assert.equal(unknownSearch.status, 400);
  assert.equal(unknownSearch.body.error.code, 'VALIDATION_FAILED');

  const unknownMenu = await request(app)
    .get('/api/commerce/restaurants/R003/menu?allergens=unicorn')
    .set(delhiHeaders);
  assert.equal(unknownMenu.status, 400);
  assert.equal(unknownMenu.body.error.code, 'VALIDATION_FAILED');
});

test('B17 missing allergen data in a synthetic fixture fails closed in search and menu', async () => {
  const { createCommerceService } = await import('../src/commerce/service.js');
  const syntheticRestaurant = {
    id: 'R001',
    name: 'Synthetic Restaurant',
    city: 'Bengaluru',
    cuisine: 'South Indian',
    lat: 12.9716,
    lng: 77.5946,
    rating: 4.5,
    openHours: '10:00-23:00',
    isOpen: true,
    priceBand: 2,
  };
  const syntheticDish = (allergens) => ({
    id: 'D0001',
    restaurantId: 'R001',
    name: 'Synthetic Dish',
    vegType: 'veg',
    jainFriendly: false,
    spiceLevel: 2,
    allergens,
    price: 200,
    prepMinutes: 10,
    rating: 4.1,
  });

  const service = createCommerceService({
    db: {},
    repository: {
      async findCandidateDishes() {
        return [
          { dish: syntheticDish(undefined), restaurant: syntheticRestaurant },
        ];
      },
    },
  });
  const profile = {
    diet: 'veg',
    allergens: [],
    city: 'Bengaluru',
    budget: 500,
    defaultBudget: 500,
    address: 'Synthetic address',
    lat: 12.9716,
    lng: 77.5946,
  };

  const search = await service.search(profile, {});
  assert.equal(search.ok, true);
  assert.deepEqual(search.restaurants, []);
  assert.equal(search.reason, 'NO_MATCHES');

  const menu = await service.getMenu(profile, 'R001', {});
  assert.equal(menu.ok, true);
  assert.deepEqual(menu.items, []);
  assert.equal(menu.reason, 'NO_MATCHES');
});

test('A06 request IDs are bounded, propagate to headers/logs, and logs redact secrets', async () => {
  const capture = createCaptureLogger();
  const logApp = createApp({ db: prisma, config, logger: capture.logger });

  // Generated ID by default.
  const first = await request(logApp).get('/health');
  await flush();
  assert.equal(first.status, 200);
  assert.match(first.headers['x-request-id'], /^[0-9a-f-]{36}$/);
  const firstLogs = capture.entries.filter(
    (entry) => entry.request_id === first.headers['x-request-id']
  );
  assert.equal(firstLogs.length, 2);
  assert.ok(firstLogs.some(entry => entry.event === 'http.request' && entry.method === 'GET' && entry.path === '/health'));
  const completed = firstLogs.find(entry => entry.event === 'http.response');
  assert.ok(completed);
  assert.equal(completed.status, 200);
  assert.equal(typeof completed.duration_ms, 'number');

  // Valid supplied ID is echoed (bounded charset/length).
  const supplied = await request(logApp)
    .get('/health')
    .set('X-Request-Id', 'client-req_123.abc');
  assert.equal(supplied.status, 200);
  assert.equal(supplied.headers['x-request-id'], 'client-req_123.abc');

  // Invalid or oversized supplied IDs are replaced with generated IDs.
  const invalid = await request(logApp)
    .get('/health')
    .set('X-Request-Id', 'bad id with spaces & token');
  assert.equal(invalid.status, 200);
  assert.notEqual(invalid.headers['x-request-id'], 'bad id with spaces & token');
  assert.match(invalid.headers['x-request-id'], /^[0-9a-f-]{36}$/);

  const oversized = await request(logApp)
    .get('/health')
    .set('X-Request-Id', 'a'.repeat(200));
  assert.equal(oversized.status, 200);
  assert.equal(oversized.headers['x-request-id'].length <= 128, true);
  assert.notEqual(oversized.headers['x-request-id'], 'a'.repeat(200));

  const second = await request(logApp).get('/health');
  assert.notEqual(second.headers['x-request-id'], first.headers['x-request-id']);

  // Exercise signup, bearer auth and a failed login; none of these private
  // values may appear in structured logs.
  const email = 'logcheck@example.test';
  const password = 'Very-Secret-Password-987';
  const address = 'Private Home Address 42';
  const signup = await request(logApp).post('/api/auth/signup').send({
    email,
    password,
    profile: {
      diet: 'veg',
      allergens: ['peanut'],
      city: 'Bengaluru',
      budget: 500,
      address,
      lat: 12.9716,
      lng: 77.5946,
    },
  });
  assert.equal(signup.status, 201, JSON.stringify(signup.body));
  const token = signup.body.token;

  const profile = await request(logApp)
    .get('/api/profile')
    .set('Authorization', `Bearer ${token}`);
  assert.equal(profile.status, 200);

  const wrongLogin = await request(logApp)
    .post('/api/auth/login')
    .send({ email, password: 'Wrong-Secret-Password-000' });
  assert.equal(wrongLogin.status, 401);
  assert.equal(wrongLogin.body.error.code, 'INVALID_CREDENTIALS');

  await flush();
  const serializedLogs = JSON.stringify(capture.entries);
  for (const secret of [password, token, address, 'Wrong-Secret-Password-000', 'Bearer']) {
    assert.equal(serializedLogs.includes(secret), false, secret);
  }
  for (const entry of capture.entries) {
    assert.equal(typeof entry.request_id, 'string');
    assert.equal(entry.request_id.length <= 128, true);
    assert.equal('headers' in entry, false);
    assert.equal('body' in entry, false);
  }
  const authFailureLog = capture.entries.find(
    (entry) =>
      entry.path === '/api/auth/login' &&
      entry.method === 'POST' &&
      entry.status === 401
  );
  assert.ok(authFailureLog);
  assert.equal(authFailureLog.error_code, 'INVALID_CREDENTIALS');

  // Pino logger redaction handles secrets even if an object is logged directly.
  const lines = [];
  const pinoLogger = createLogger(
    { LOG_LEVEL: 'info' },
    {
      write(line) {
        lines.push(line);
      },
    }
  );
  pinoLogger.info(
    {
      request_id: 'redact-check',
      token: 'tok-secret-value',
      password: 'pw-secret-value',
      passwordHash: 'hash-secret-value',
      email: 'email-secret-value@example.test',
      address: 'address-secret-value',
      confirmation_id: 'confirmation-secret-value',
      rawDescription: 'description-secret-value',
      headers: {
        authorization: 'Bearer auth-secret-value',
        cookie: 'cookie-secret-value',
      },
      nested: { authorization: 'Bearer nested-secret-value' },
      DATABASE_URL: 'postgresql://user:db-secret-value@localhost/twiggy_dev',
    },
    'redaction check'
  );
  await flush();
  assert.equal(lines.length, 1);
  const parsed = JSON.parse(lines[0]);
  assert.equal(parsed.request_id, 'redact-check');
  assert.equal(parsed.token, '[REDACTED]');
  assert.equal(parsed.password, '[REDACTED]');
  assert.equal(parsed.passwordHash, '[REDACTED]');
  assert.equal(parsed.email, '[REDACTED]');
  assert.equal(parsed.address, '[REDACTED]');
  assert.equal(parsed.confirmation_id, '[REDACTED]');
  assert.equal(parsed.rawDescription, '[REDACTED]');
  assert.equal(parsed.headers.authorization, '[REDACTED]');
  assert.equal(parsed.headers.cookie, '[REDACTED]');
  assert.equal(parsed.nested.authorization, '[REDACTED]');
  assert.equal(parsed.DATABASE_URL, '[REDACTED]');
  assert.equal(lines[0].includes('secret-value'), false);
});

test('typed errors hide internal details and health reports 503 when the database is unavailable', async () => {
  const capture = createCaptureLogger();
  const failingDb = {
    session: {
      async findUnique() {
        throw new Error('LEAKY_INTERNAL_DETAIL');
      },
    },
  };
  const failingApp = createApp({
    db: failingDb,
    config,
    logger: capture.logger,
  });

  const failed = await request(failingApp)
    .get('/api/profile')
    .set('Authorization', 'Bearer leaky-token-value');
  await flush();
  assert.equal(failed.status, 500);
  assert.deepEqual(failed.body, {
    error: { code: 'INTERNAL_ERROR', message: 'Internal server error' },
  });
  assert.match(failed.headers['x-request-id'], /^[0-9a-f-]{36}$/);
  assert.equal(JSON.stringify(failed.body).includes('LEAKY_INTERNAL_DETAIL'), false);

  const failedLogs = capture.entries.filter(
    (entry) => entry.request_id === failed.headers['x-request-id']
  );
  const errorEntry = failedLogs.find((entry) => entry.level === 'error');
  assert.ok(errorEntry);
  assert.equal(errorEntry.error_name, 'Error');
  const serializedLogs = JSON.stringify(capture.entries);
  assert.equal(serializedLogs.includes('LEAKY_INTERNAL_DETAIL'), false);
  assert.equal(serializedLogs.includes('leaky-token-value'), false);

  const downCapture = createCaptureLogger();
  const downApp = createApp({
    db: {
      async $queryRaw() {
        throw new Error('DATABASE_DOWN_INTERNAL');
      },
    },
    config,
    logger: downCapture.logger,
  });
  const healthDown = await request(downApp).get('/health');
  await flush();
  assert.equal(healthDown.status, 503);
  assert.equal(healthDown.body.status, 'unavailable');
  assert.equal(healthDown.body.error.code, 'DEPENDENCY_UNAVAILABLE');
  assert.equal(healthDown.body.error.message, 'Database unavailable');
  assert.equal(JSON.stringify(healthDown.body).includes('DATABASE_DOWN_INTERNAL'), false);
  const downLog = downCapture.entries.find(
    (entry) => entry.request_id === healthDown.headers['x-request-id'] && entry.event === 'http.response'
  );
  assert.ok(downLog);
  assert.equal(downLog.error_code, 'DEPENDENCY_UNAVAILABLE');
  assert.equal(JSON.stringify(downCapture.entries).includes('DATABASE_DOWN_INTERNAL'), false);

  // Normal health stays 200 and unknown routes return typed JSON errors.
  const healthUp = await request(app).get('/health');
  assert.equal(healthUp.status, 200);
  assert.equal(healthUp.body.status, 'ok');

  const missing = await request(app).get('/api/does-not-exist');
  assert.equal(missing.status, 404);
  assert.equal(missing.body.error.code, 'NOT_FOUND');
  assert.match(missing.headers['x-request-id'], /^[0-9a-f-]{36}$/);
});
