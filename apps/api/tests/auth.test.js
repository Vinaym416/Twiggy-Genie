import 'dotenv/config';
import test, { after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { configureTestDatabase } from '../support/db-setup.js';

configureTestDatabase();

const { default: request } = await import('supertest');
const { createApp } = await import('../src/app.js');
const { prisma } = await import('../src/db/client.js');
const { loadConfig } = await import('../src/config/env.js');
const { hashToken } = await import('../src/auth/tokens.js');

const config = loadConfig();
const app = createApp({ db: prisma, config });

const signupPayload = (overrides = {}) => {
  const { profile: profileOverrides, ...rest } = overrides;
  return {
    email: 'demo@example.test',
    password: 'Use-A-Unique-Local-Test-Password',
    ...rest,
    profile: {
      diet: 'veg',
      allergens: ['peanut'],
      city: 'Bengaluru',
      budget: 500,
      address: 'Simulated signup address',
      lat: 12.9716,
      lng: 77.5946,
      ...profileOverrides,
    },
  };
};

async function resetDb() {
  await prisma.user.deleteMany();
}

beforeEach(resetDb);

after(async () => {
  await resetDb();
  await prisma.$disconnect();
});

test('health endpoint responds with ok', async () => {
  const res = await request(app).get('/health');
  assert.equal(res.status, 200);
  assert.equal(res.body.status, 'ok');
});

test('API allows browser requests from the configured web origin', async () => {
  const origin = new URL(config.WEB_ORIGIN).origin;
  const res = await request(app)
    .options('/api/auth/login')
    .set('Origin', origin)
    .set('Access-Control-Request-Method', 'POST')
    .set('Access-Control-Request-Headers', 'authorization,content-type');

  assert.equal(res.status, 204);
  assert.equal(res.headers['access-control-allow-origin'], origin);
  assert.match(res.headers['access-control-allow-headers'], /Authorization/i);
});

test('API allows configured additional web origins', async () => {
  const localOrigin = 'http://localhost:5173';
  const localApp = createApp({
    db: prisma,
    config: { ...config, WEB_ORIGINS: localOrigin },
  });
  const res = await request(localApp)
    .options('/api/auth/login')
    .set('Origin', localOrigin)
    .set('Access-Control-Request-Method', 'POST')
    .set('Access-Control-Request-Headers', 'authorization,content-type');

  assert.equal(res.status, 204);
  assert.equal(res.headers['access-control-allow-origin'], localOrigin);
});

test('API rejects cross-origin state-changing requests', async () => {
  const res = await request(app)
    .post('/api/auth/login')
    .set('Origin', 'https://untrusted.example')
    .send({});

  assert.equal(res.status, 403);
  assert.equal(res.body.error.code, 'INVALID_ORIGIN');
});

test('signup creates user/profile/cart/session and returns only safe fields', async () => {
  const password = 'Use-A-Unique-Local-Test-Password';
  const res = await request(app)
    .post('/api/auth/signup')
    .send(signupPayload({ email: '  Demo@Example.Test  ', password }));

  assert.equal(res.status, 201);
  assert.deepEqual(Object.keys(res.body).sort(), ['profile', 'token']);
  assert.equal(typeof res.body.token, 'string');
  assert.ok(res.body.token.length >= 32);
  assert.deepEqual(res.body.profile, {
    diet: 'veg',
    allergens: ['peanut'],
    city: 'Bengaluru',
    budget: 500,
    address: 'Simulated signup address',
    lat: 12.9716,
    lng: 77.5946,
  });
  assert.equal(JSON.stringify(res.body).includes('password'), false);
  assert.equal(JSON.stringify(res.body).includes('passwordHash'), false);
  assert.equal(JSON.stringify(res.body).includes('tokenHash'), false);

  const user = await prisma.user.findUnique({
    where: { email: 'demo@example.test' },
    include: { profile: true, cart: true, sessions: true },
  });
  assert.ok(user);
  assert.equal(user.isEval, false);
  assert.ok(user.passwordHash.startsWith('scrypt$'));
  assert.equal(user.passwordHash.includes(password), false);
  assert.equal(user.sessions.length, 1);
  assert.equal(user.sessions[0].tokenHash, hashToken(res.body.token));
  assert.notEqual(user.sessions[0].tokenHash, res.body.token);
  assert.ok(user.cart);
  assert.equal(user.cart.version, 0);
  assert.equal(user.profile.defaultBudget, 500);

  const profileRes = await request(app)
    .get('/api/profile')
    .set('Authorization', `Bearer ${res.body.token}`);
  assert.equal(profileRes.status, 200);
  assert.deepEqual(profileRes.body, { profile: res.body.profile });
});

test('signup validates email, password, profile fields, allergens and coordinates', async () => {
  const invalidCases = [
    { email: 'not-an-email' },
    { email: 'name@example' },
    { email: 'name@@example.com' },
    { email: 'name@example..com' },
    { email: 'name@example.c' },
    { password: 'short' },
    { profile: { address: '   ' } },
    { profile: { city: 'Atlantis' } },
    { profile: { diet: 'keto' } },
    { profile: { allergens: ['unicorn'] } },
    { profile: { budget: 0 } },
    { profile: { budget: -100 } },
    { profile: { budget: 12.5 } },
    { profile: { budget: 1_000_001 } },
    { profile: { lat: 91 } },
    { profile: { lng: -181 } },
  ];

  for (const override of invalidCases) {
    const res = await request(app).post('/api/auth/signup').send(signupPayload(override));
    assert.equal(res.status, 400, JSON.stringify(override));
    assert.equal(res.body.error.code, 'VALIDATION_FAILED');
  }

  const first = await request(app).post('/api/auth/signup').send(signupPayload());
  assert.equal(first.status, 201);
  const duplicate = await request(app).post('/api/auth/signup').send(signupPayload());
  assert.equal(duplicate.status, 409);
  assert.equal(duplicate.body.error.code, 'EMAIL_TAKEN');
});

test('login accepts normalized email, rejects wrong password and returns new token', async () => {
  const signup = await request(app).post('/api/auth/signup').send(signupPayload());
  assert.equal(signup.status, 201);

  const wrong = await request(app)
    .post('/api/auth/login')
    .send({ email: 'demo@example.test', password: 'Wrong-Password-123' });
  assert.equal(wrong.status, 401);
  assert.equal(wrong.body.error.code, 'INVALID_CREDENTIALS');

  const login = await request(app)
    .post('/api/auth/login')
    .send({ email: '  DEMO@EXAMPLE.TEST ', password: 'Use-A-Unique-Local-Test-Password' });
  assert.equal(login.status, 200);
  assert.deepEqual(Object.keys(login.body).sort(), ['profile', 'token']);
  assert.notEqual(login.body.token, signup.body.token);
  assert.deepEqual(login.body.profile, signup.body.profile);

  const sessions = await prisma.session.findMany();
  assert.equal(sessions.length, 2);
});

test('logout revokes only the current bearer session', async () => {
  const signup = await request(app).post('/api/auth/signup').send(signupPayload());
  const login = await request(app)
    .post('/api/auth/login')
    .send({ email: 'demo@example.test', password: 'Use-A-Unique-Local-Test-Password' });

  const logout = await request(app)
    .post('/api/auth/logout')
    .set('Authorization', `Bearer ${signup.body.token}`);
  assert.equal(logout.status, 204);
  assert.equal(logout.text, '');

  const revoked = await request(app)
    .get('/api/profile')
    .set('Authorization', `Bearer ${signup.body.token}`);
  assert.equal(revoked.status, 401);
  assert.equal(revoked.body.error.code, 'UNAUTHENTICATED');

  const otherSession = await request(app)
    .get('/api/profile')
    .set('Authorization', `Bearer ${login.body.token}`);
  assert.equal(otherSession.status, 200);

  const session = await prisma.session.findFirst({
    where: { tokenHash: hashToken(signup.body.token) },
  });
  assert.ok(session.revokedAt);
});

test('bearer middleware rejects missing, fake and expired tokens', async () => {
  const missing = await request(app).get('/api/profile');
  assert.equal(missing.status, 401);
  assert.equal(missing.body.error.code, 'UNAUTHENTICATED');

  const fake = await request(app)
    .get('/api/profile')
    .set('Authorization', 'Bearer definitely-not-a-real-token');
  assert.equal(fake.status, 401);

  const logoutNoAuth = await request(app).post('/api/auth/logout');
  assert.equal(logoutNoAuth.status, 401);

  let clock = new Date('2026-01-01T00:00:00.000Z');
  const clockApp = createApp({ db: prisma, config, now: () => clock });
  const signup = await request(clockApp).post('/api/auth/signup').send(signupPayload());
  assert.equal(signup.status, 201);

  clock = new Date(clock.getTime() + config.TOKEN_TTL_HOURS * 3600 * 1000 + 1000);
  const expired = await request(clockApp)
    .get('/api/profile')
    .set('Authorization', `Bearer ${signup.body.token}`);
  assert.equal(expired.status, 401);
  assert.equal(expired.body.error.code, 'UNAUTHENTICATED');
});

test('users A and B are isolated; profile edit only affects the owner', async () => {
  const a = await request(app)
    .post('/api/auth/signup')
    .send(signupPayload({ email: 'a@example.test', profile: { city: 'Bengaluru', diet: 'veg' } }));
  const b = await request(app)
    .post('/api/auth/signup')
    .send(signupPayload({ email: 'b@example.test', profile: { city: 'Pune', diet: 'nonveg' } }));

  assert.equal(a.status, 201);
  assert.equal(b.status, 201);

  const profileA = await request(app)
    .get('/api/profile')
    .set('Authorization', `Bearer ${a.body.token}`);
  const profileB = await request(app)
    .get('/api/profile')
    .set('Authorization', `Bearer ${b.body.token}`);
  assert.equal(profileA.body.profile.city, 'Bengaluru');
  assert.equal(profileB.body.profile.city, 'Pune');

  const patchA = await request(app)
    .patch('/api/profile')
    .set('Authorization', `Bearer ${a.body.token}`)
    .send({ diet: 'jain', budget: 700 });
  assert.equal(patchA.status, 200);
  assert.equal(patchA.body.profile.diet, 'jain');
  assert.equal(patchA.body.profile.budget, 700);
  assert.equal(patchA.body.cartInvalidated, true);

  const profileBAfter = await request(app)
    .get('/api/profile')
    .set('Authorization', `Bearer ${b.body.token}`);
  assert.equal(profileBAfter.body.profile.city, 'Pune');
  assert.equal(profileBAfter.body.profile.diet, 'nonveg');
  assert.equal(profileBAfter.body.profile.budget, 500);

  const [userA, userB] = await Promise.all([
    prisma.user.findUnique({ where: { email: 'a@example.test' }, include: { cart: true } }),
    prisma.user.findUnique({ where: { email: 'b@example.test' }, include: { cart: true } }),
  ]);
  assert.notEqual(userA.id, userB.id);
  assert.notEqual(userA.cart.id, userB.cart.id);
  assert.equal(userA.cart.version, 1);
  assert.equal(userB.cart.version, 0);
});

test('eval token returns only a token, creates fresh normalized user/profile/cart, and defaults budget', async () => {
  const body = { diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 500 };
  const first = await request(app).post('/api/eval/token').send(body);
  assert.equal(first.status, 200);
  assert.deepEqual(Object.keys(first.body), ['token']);
  assert.equal(typeof first.body.token, 'string');

  const profileRes = await request(app)
    .get('/api/profile')
    .set('Authorization', `Bearer ${first.body.token}`);
  assert.equal(profileRes.status, 200);
  assert.deepEqual(profileRes.body.profile, {
    diet: 'veg',
    allergens: ['peanut'],
    city: 'Bengaluru',
    budget: 500,
    address: 'Simulated eval address - Bengaluru city centre (approximate)',
    lat: 12.9716,
    lng: 77.5946,
  });

  const user = await prisma.user.findFirst({
    where: { sessions: { some: { tokenHash: hashToken(first.body.token) } } },
    include: { profile: true, cart: { include: { items: true } }, sessions: true },
  });
  assert.ok(user);
  assert.equal(user.isEval, true);
  assert.equal(user.email, null);
  assert.equal(user.passwordHash, null);
  assert.ok(user.cart);
  assert.equal(user.cart.items.length, 0);
  assert.equal(user.sessions[0].tokenHash, hashToken(first.body.token));
  assert.notEqual(user.sessions[0].tokenHash, first.body.token);

  const second = await request(app).post('/api/eval/token').send(body);
  assert.equal(second.status, 200);
  assert.notEqual(second.body.token, first.body.token);

  const secondUser = await prisma.user.findFirst({
    where: { sessions: { some: { tokenHash: hashToken(second.body.token) } } },
    include: { cart: true },
  });
  assert.ok(secondUser);
  assert.notEqual(secondUser.id, user.id);
  assert.notEqual(secondUser.cart.id, user.cart.id);

  const defaults = await request(app).post('/api/eval/token').send({ diet: 'jain', city: 'Delhi' });
  assert.equal(defaults.status, 200);
  const defaultsProfile = await request(app)
    .get('/api/profile')
    .set('Authorization', `Bearer ${defaults.body.token}`);
  assert.equal(defaultsProfile.body.profile.budget, 500);
  assert.deepEqual(defaultsProfile.body.profile.allergens, []);
  assert.equal(defaultsProfile.body.profile.lat, 28.6139);
});

test('eval token accepts all four normalized diets and rejects invalid city/diet/allergen/budget', async () => {
  const cases = [
    ['veg', 'veg'],
    ['jain', 'jain'],
    ['eggetarian', 'eggetarian'],
    ['nonveg', 'nonveg'],
    ['VEGETARIAN', 'veg'],
  ];

  for (const [inputDiet, expectedDiet] of cases) {
    const res = await request(app)
      .post('/api/eval/token')
      .send({ diet: inputDiet, city: 'bangalore', budget: 300 });
    assert.equal(res.status, 200, inputDiet);
    const profileRes = await request(app)
      .get('/api/profile')
      .set('Authorization', `Bearer ${res.body.token}`);
    assert.equal(profileRes.body.profile.diet, expectedDiet);
    assert.equal(profileRes.body.profile.city, 'Bengaluru');
  }

  const beforeCount = await prisma.user.count();
  const invalidCases = [
    { diet: 'keto', city: 'Bengaluru' },
    { diet: 'veg', city: 'Atlantis' },
    { diet: 'veg', city: 'Bengaluru', budget: 0 },
    { diet: 'veg', city: 'Bengaluru', budget: -50 },
    { diet: 'veg', city: 'Bengaluru', budget: 1.5 },
    { diet: 'veg', city: 'Bengaluru', budget: '500' },
    { diet: 'veg', city: 'Bengaluru', allergens: ['unicorn'] },
    { diet: 'veg', city: 'Bengaluru', allergens: 'peanut' },
  ];

  for (const payload of invalidCases) {
    const res = await request(app).post('/api/eval/token').send(payload);
    assert.equal(res.status, 400, JSON.stringify(payload));
    assert.equal(res.body.error.code, 'VALIDATION_FAILED');
  }

  assert.equal(await prisma.user.count(), beforeCount);
});

test('profile patch validates input, increments cart version and supersedes previews', async () => {
  const signup = await request(app).post('/api/auth/signup').send(signupPayload());
  assert.equal(signup.status, 201);

  const user = await prisma.user.findUnique({
    where: { email: 'demo@example.test' },
    include: { cart: true },
  });
  const confirmation = await prisma.confirmation.create({
    data: {
      tokenHash: 'test-confirmation-hash',
      cartId: user.cart.id,
      userId: user.id,
      cartVersion: 0,
      snapshotHash: 'snapshot-hash',
      expiresAt: new Date(Date.now() + 5 * 60 * 1000),
    },
  });

  const patch = await request(app)
    .patch('/api/profile')
    .set('Authorization', `Bearer ${signup.body.token}`)
    .send({
      diet: 'jain',
      allergens: ['soy', 'soya'],
      city: 'Pune',
      budget: 750,
      address: 'Updated simulated address',
      lat: 18.5204,
      lng: 73.8567,
    });

  assert.equal(patch.status, 200);
  assert.deepEqual(patch.body.profile, {
    diet: 'jain',
    allergens: ['soy'],
    city: 'Pune',
    budget: 750,
    address: 'Updated simulated address',
    lat: 18.5204,
    lng: 73.8567,
  });
  assert.equal(patch.body.cartInvalidated, true);
  assert.equal(patch.body.cartVersion, 1);
  assert.equal(JSON.stringify(patch.body).includes('password'), false);

  const [cart, storedProfile, storedConfirmation] = await Promise.all([
    prisma.cart.findUnique({ where: { userId: user.id } }),
    prisma.profile.findUnique({ where: { userId: user.id } }),
    prisma.confirmation.findUnique({ where: { id: confirmation.id } }),
  ]);
  assert.equal(cart.version, 1);
  assert.equal(storedProfile.defaultBudget, 750);
  assert.ok(storedConfirmation.supersededAt);

  const invalidPatches = [
    {},
    { diet: 'keto' },
    { city: 'Atlantis' },
    { budget: 0 },
    { allergens: ['unicorn'] },
    { address: '   ' },
    { lat: 95 },
    { lng: 200 },
    { unknownField: true },
  ];
  for (const payload of invalidPatches) {
    const res = await request(app)
      .patch('/api/profile')
      .set('Authorization', `Bearer ${signup.body.token}`)
      .send(payload);
    assert.equal(res.status, 400, JSON.stringify(payload));
    assert.equal(res.body.error.code, 'VALIDATION_FAILED');
  }

  const cartAfterInvalid = await prisma.cart.findUnique({ where: { userId: user.id } });
  assert.equal(cartAfterInvalid.version, 1);
});

test('database stores only hashed passwords and token digests', async () => {
  const signup = await request(app).post('/api/auth/signup').send(signupPayload());
  const evalRes = await request(app)
    .post('/api/eval/token')
    .send({ diet: 'veg', city: 'Mumbai' });

  const users = await prisma.user.findMany({ include: { sessions: true } });
  const allTokens = [signup.body.token, evalRes.body.token];

  for (const user of users) {
    if (user.email) {
      assert.match(user.passwordHash, /^scrypt\$/);
      assert.equal(user.passwordHash.includes('Use-A-Unique-Local-Test-Password'), false);
    } else {
      assert.equal(user.passwordHash, null);
    }
    for (const session of user.sessions) {
      assert.match(session.tokenHash, /^[a-f0-9]{64}$/);
      assert.equal(allTokens.includes(session.tokenHash), false);
      assert.equal(
        session.tokenHash,
        createHash('sha256')
          .update(allTokens.find((token) => hashToken(token) === session.tokenHash))
          .digest('hex')
      );
    }
  }
});


const browserOrigin = new URL(config.WEB_ORIGIN).origin;
function web(req, cookie, sessionId) {
  req.set('Origin', browserOrigin).set('X-Twiggy-Web', '1');
  if (cookie) req.set('Cookie', cookie);
  if (sessionId) req.set('X-Twiggy-Session', sessionId);
  return req;
}
function cookieFrom(result) {
  return result.headers['set-cookie'][0].split(';')[0];
}

test('browser login creates a persistent HttpOnly Secure Lax cookie, never exposes the login token', async () => {
  const productionApp = createApp({ db: prisma, config: { ...config, NODE_ENV: 'production' } });
  const signup = await web(request(productionApp).post('/api/auth/signup')).send(signupPayload());
  assert.equal(signup.status, 201, signup.text);
  assert.equal(signup.body.token, undefined);
  assert.equal(signup.body.user.email, 'demo@example.test');
  const rawCookie = signup.headers['set-cookie'][0];
  assert.match(rawCookie, /HttpOnly/i);
  assert.match(rawCookie, /Secure/i);
  assert.match(rawCookie, /SameSite=Lax/i);
  assert.match(rawCookie, /Expires=/i);
  assert.doesNotMatch(rawCookie, /Domain=/i);
  const cookie = cookieFrom(signup);
  const restored = await request(productionApp).get('/api/auth/session').set('Cookie', cookie);
  assert.deepEqual(restored.body, signup.body);
  assert.equal(restored.headers['cache-control'], 'no-store');
  const copied = await request(productionApp).get('/api/profile').set('Authorization', 'Bearer ' + cookie.split('=')[1]);
  assert.equal(copied.status, 401);
  const csrf = await request(productionApp).patch('/api/profile').set('Cookie', cookie).send({ budget: 200 });
  assert.equal(csrf.status, 403);
  const invalidOrigin = await web(request(productionApp).patch('/api/profile'), cookie, signup.body.sessionId)
    .set('Origin', 'https://attacker.example').send({ budget: 200 });
  assert.equal(invalidOrigin.status, 403);
  const valid = await web(request(productionApp).patch('/api/profile'), cookie, signup.body.sessionId).send({ budget: 650 });
  assert.equal(valid.status, 200);
  const afterReload = await request(productionApp).get('/api/auth/session').set('Cookie', cookie);
  assert.equal(afterReload.body.profile.budget, 650);
  const logout = await web(request(productionApp).post('/api/auth/logout'), cookie, signup.body.sessionId);
  assert.equal(logout.status, 204);
  assert.match(logout.headers['set-cookie'][0], /twiggy_session=;/);
  assert.equal((await request(productionApp).get('/api/auth/session').set('Cookie', cookie)).status, 401);
});

test('browser account switch invalidates prior session, blocks stale tabs and preserves isolation', async () => {
  const a = await web(request(app).post('/api/auth/signup')).send(signupPayload({ email: 'a@example.test' }));
  const b = await web(request(app).post('/api/auth/signup'), cookieFrom(a)).send(signupPayload({ email: 'b@example.test', profile: { budget: 800 } }));
  assert.equal(b.status, 201, b.text);
  assert.equal((await request(app).get('/api/auth/session').set('Cookie', cookieFrom(a))).status, 401);
  const stale = await web(request(app).patch('/api/profile'), cookieFrom(b), a.body.sessionId).send({ budget: 999 });
  assert.equal(stale.status, 401);
  const current = await request(app).get('/api/auth/session').set('Cookie', cookieFrom(b));
  assert.equal(current.body.user.email, 'b@example.test');
  assert.equal(current.body.profile.budget, 800);
});

test('browser expiry and separate short-lived MCP credentials, including real SDK and parent revocation', async () => {
  const { connectMcpClient } = await import('../src/mcp/client.js');
  const { once } = await import('node:events');
  let clock = new Date();
  const clockApp = createApp({ db: prisma, config, now: () => clock });
  const signup = await web(request(clockApp).post('/api/auth/signup')).send(signupPayload());
  const cookie = cookieFrom(signup);
  const mint = () => web(request(clockApp).post('/api/auth/mcp-token'), cookie, signup.body.sessionId);
  const first = await mint();
  assert.equal(first.status, 201, first.text);
  assert.notEqual(first.body.token, cookie.split('=')[1]);
  assert.equal(new Date(first.body.expiresAt).getTime() - clock.getTime(), 900000);
  assert.equal((await request(clockApp).get('/api/profile').set('Authorization', 'Bearer ' + first.body.token)).status, 401);
  assert.equal((await request(clockApp).post('/mcp').set('Cookie', cookie).send({})).status, 401);
  const server = clockApp.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = 'http://127.0.0.1:' + server.address().port + '/mcp';
  try {
    const connection = await connectMcpClient({ url, token: first.body.token });
    assert.equal((await connection.client.listTools()).tools.length, 8);
    await connection.close();
    clock = new Date(clock.getTime() + 900001);
    await assert.rejects(connectMcpClient({url, token: first.body.token}));
    assert.equal((await request(clockApp).get('/api/auth/session').set('Cookie', cookie)).status, 200);
    const second = await mint();
    await web(request(clockApp).post('/api/auth/logout'), cookie, signup.body.sessionId);
    await assert.rejects(connectMcpClient({url, token: second.body.token}));
    const login = await web(request(clockApp).post('/api/auth/login')).send({ email: 'demo@example.test', password: signupPayload().password });
    clock = new Date(clock.getTime() + config.WEB_SESSION_TTL_HOURS * 3600000 + 1000);
    assert.equal((await request(clockApp).get('/api/auth/session').set('Cookie', cookieFrom(login))).status, 401);
  } finally {
    await new Promise(resolve => { server.close(resolve); server.closeAllConnections?.(); });
  }
});
