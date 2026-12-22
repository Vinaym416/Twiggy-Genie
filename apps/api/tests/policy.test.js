import test from 'node:test';
import assert from 'node:assert/strict';
import { loadCatalogue } from '../../../scripts/inspect-data.js';
import {
  CITY_CENTERS,
  calculateEta,
  calculateTravelMinutes,
  evaluateEligibility,
  excludedAllergens,
  haversineKm,
  matchesDiet,
  normalizeAllergen,
  normalizeProfile,
  priceAndCartTotal,
  rankCandidates,
} from '../src/policy/index.js';

const restaurant = (overrides = {}) => ({
  id: 'R001',
  name: 'Chaat Hub 1',
  city: 'Bengaluru',
  cuisine: 'South Indian',
  lat: 12.9716,
  lng: 77.5946,
  rating: 4.5,
  openHours: '10:00-23:00',
  isOpen: true,
  priceBand: 2,
  ...overrides,
});

const dish = (overrides = {}) => ({
  id: 'D0001',
  restaurantId: 'R001',
  name: 'Mysore Masala Dosa',
  vegType: 'veg',
  jainFriendly: false,
  spiceLevel: 3,
  allergens: [],
  price: 200,
  prepMinutes: 10,
  rating: 4.1,
  ...overrides,
});

const profile = (overrides = {}) => ({
  diet: 'veg',
  allergens: [],
  defaultBudget: 500,
  city: 'Bengaluru',
  address: 'Simulated address',
  lat: 12.9716,
  lng: 77.5946,
  ...overrides,
});

// Independent reference implementation used only in tests.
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

test('normalizeProfile normalizes aliases, dedupes allergens and flags unknown terms', () => {
  const normalized = normalizeProfile(
    profile({
      diet: 'Vegetarian',
      city: 'bangalore',
      allergens: ['peanuts', 'milk', 'soya', 'peanut', 'mystery'],
      defaultBudget: 450,
    })
  );

  assert.equal(normalized.diet, 'veg');
  assert.equal(normalized.city, 'Bengaluru');
  assert.deepEqual(normalized.knownAllergens, ['peanut', 'dairy', 'soy']);
  assert.deepEqual(normalized.unknownAllergens, ['mystery']);
  assert.deepEqual(normalized.allergens, ['peanut', 'dairy', 'soy', 'mystery']);
  assert.equal(normalized.budget, 450);
  assert.equal(normalized.defaultBudget, 450);
});

test('excludedAllergens unions profile and request aliases and reports unknown/ambiguous terms', () => {
  const result = excludedAllergens(
    profile({ allergens: ['peanuts', 'milk'] }),
    ['soya', 'tree nuts', 'peanut', 'mystery', 'nuts']
  );

  assert.deepEqual(result.known, ['dairy', 'peanut', 'soy', 'tree_nut']);
  assert.deepEqual(result.unknown, ['mystery', 'nuts']);
  assert.equal(normalizeAllergen('peanuts'), 'peanut');
  assert.equal(normalizeAllergen('tree nut'), 'tree_nut');
  assert.equal(normalizeAllergen('soya'), 'soy');
  assert.equal(normalizeAllergen('milk'), 'dairy');
  assert.equal(normalizeAllergen('nuts'), null);
  assert.equal(normalizeAllergen('unicorn'), null);

  // Input arrays are not mutated.
  const req = ['soya'];
  excludedAllergens(profile({ allergens: ['milk'] }), req);
  assert.deepEqual(req, ['soya']);
});

test('matchesDiet follows the diet matrix including Jain flag and veg_type agreement', () => {
  const veg = dish({ vegType: 'veg' });
  const vegJainTrue = dish({ vegType: 'veg', jainFriendly: true });
  const egg = dish({ vegType: 'egg', jainFriendly: false });
  const eggJainTrue = dish({ vegType: 'egg', jainFriendly: true });
  const nonveg = dish({ vegType: 'nonveg', jainFriendly: false });
  const nonvegJainTrue = dish({ vegType: 'nonveg', jainFriendly: true });

  assert.equal(matchesDiet(veg, 'veg'), true);
  assert.equal(matchesDiet(egg, 'veg'), false);
  assert.equal(matchesDiet(nonveg, 'veg'), false);

  assert.equal(matchesDiet(vegJainTrue, 'jain'), true);
  assert.equal(matchesDiet(veg, 'jain'), false);
  // Jain flag is not enough when veg_type disagrees.
  assert.equal(matchesDiet(eggJainTrue, 'jain'), false);
  assert.equal(matchesDiet(nonvegJainTrue, 'jain'), false);

  assert.equal(matchesDiet(veg, 'eggetarian'), true);
  assert.equal(matchesDiet(egg, 'eggetarian'), true);
  assert.equal(matchesDiet(nonveg, 'eggetarian'), false);

  assert.equal(matchesDiet(veg, 'nonveg'), true);
  assert.equal(matchesDiet(egg, 'nonveg'), true);
  assert.equal(matchesDiet(nonveg, 'nonveg'), true);

  assert.equal(matchesDiet(veg, 'keto'), false);
});

test('evaluateEligibility enforces city, closed, diet, allergens and unknown safety', () => {
  const r = restaurant();
  const d = dish();

  assert.deepEqual(evaluateEligibility(d, r, profile()), {
    eligible: true,
    code: null,
    message: null,
  });

  // Foreign city.
  assert.equal(
    evaluateEligibility(d, restaurant(), profile({ city: 'Mumbai' })).code,
    'CITY_MISMATCH'
  );

  // Closed record.
  assert.equal(
    evaluateEligibility(d, restaurant({ isOpen: false }), profile()).code,
    'RESTAURANT_CLOSED'
  );

  // Diet conflicts.
  assert.equal(
    evaluateEligibility(dish({ vegType: 'nonveg' }), r, profile({ diet: 'veg' })).code,
    'DIET_CONFLICT'
  );
  assert.equal(
    evaluateEligibility(
      dish({ vegType: 'veg', jainFriendly: false }),
      r,
      profile({ diet: 'jain' })
    ).code,
    'DIET_CONFLICT'
  );
  assert.equal(
    evaluateEligibility(
      dish({ vegType: 'veg', jainFriendly: true }),
      r,
      profile({ diet: 'jain' })
    ).eligible,
    true
  );

  // Profile restrictions cannot be loosened by request arguments.
  assert.equal(
    evaluateEligibility(
      dish({ vegType: 'nonveg' }),
      r,
      profile({ diet: 'veg' }),
      { diet: 'nonveg', veg: false }
    ).code,
    'DIET_CONFLICT'
  );
  assert.equal(
    evaluateEligibility(
      dish({ vegType: 'veg', jainFriendly: false }),
      r,
      profile({ diet: 'jain' }),
      { diet: 'nonveg', veg: false }
    ).code,
    'DIET_CONFLICT'
  );
  assert.equal(
    evaluateEligibility(
      dish({ vegType: 'nonveg' }),
      r,
      profile({ diet: 'eggetarian' }),
      { diet: 'nonveg' }
    ).code,
    'DIET_CONFLICT'
  );

  // Allergen conflicts, aliases and dairy-free.
  const peanutDish = dish({ id: 'D0010', allergens: ['peanut'] });
  assert.equal(
    evaluateEligibility(peanutDish, r, profile({ allergens: ['peanut'] })).code,
    'ALLERGEN_CONFLICT'
  );
  assert.equal(
    evaluateEligibility(peanutDish, r, profile({ allergens: ['peanuts'] })).code,
    'ALLERGEN_CONFLICT'
  );
  assert.equal(
    evaluateEligibility(
      dish({ allergens: ['dairy'] }),
      r,
      profile({ allergens: ['milk'] })
    ).code,
    'ALLERGEN_CONFLICT'
  );
  assert.equal(
    evaluateEligibility(peanutDish, r, profile({ allergens: [] }), {
      allergens: ['peanuts'],
    }).code,
    'ALLERGEN_CONFLICT'
  );

  // Unknown exclusions and missing/unknown dish allergen data are unverified.
  assert.equal(
    evaluateEligibility(d, r, profile({ allergens: ['mystery'] })).code,
    'ALLERGEN_UNVERIFIED'
  );
  assert.equal(
    evaluateEligibility(d, r, profile(), { allergens: ['nuts'] }).code,
    'ALLERGEN_UNVERIFIED'
  );
  assert.equal(
    evaluateEligibility(dish({ allergens: undefined }), r, profile()).code,
    'ALLERGEN_UNVERIFIED'
  );
  assert.equal(
    evaluateEligibility(dish({ allergens: ['mystery'] }), r, profile()).code,
    'ALLERGEN_UNVERIFIED'
  );
});

test('evaluateEligibility applies price, quantity, rating, spice, query and ETA filters', () => {
  const r = restaurant({ rating: 4.5 });
  const d = dish({ price: 200, spiceLevel: 3, prepMinutes: 10, rating: 4.1 });

  assert.equal(
    evaluateEligibility(d, r, profile(), { max_price: 200 }).eligible,
    true
  );
  assert.equal(
    evaluateEligibility(d, r, profile(), { max_price: 199 }).code,
    'BUDGET_EXCEEDED'
  );
  assert.equal(
    evaluateEligibility(d, r, profile(), { quantity: 2, max_total: 400 }).eligible,
    true
  );
  assert.equal(
    evaluateEligibility(d, r, profile(), { quantity: 2, max_total: 399 }).code,
    'BUDGET_EXCEEDED'
  );
  // Saved profile budget is the default total limit.
  assert.equal(
    evaluateEligibility(d, r, profile({ defaultBudget: 300 }), { quantity: 2 }).code,
    'BUDGET_EXCEEDED'
  );
  assert.equal(
    evaluateEligibility(d, r, profile({ defaultBudget: 300 }), {
      quantity: 2,
      max_total: 400,
    }).eligible,
    true
  );

  assert.equal(
    evaluateEligibility(d, r, profile({ defaultBudget: 500 }), {
      min_rating: 4.5,
    }).eligible,
    true
  );
  assert.equal(
    evaluateEligibility(d, r, profile({ defaultBudget: 500 }), {
      min_rating: 4.6,
    }).code,
    'FILTER_MISMATCH'
  );
  assert.equal(
    evaluateEligibility(d, r, profile({ defaultBudget: 500 }), {
      min_spice: 3,
      max_spice: 3,
    }).eligible,
    true
  );
  assert.equal(
    evaluateEligibility(d, r, profile({ defaultBudget: 500 }), {
      min_spice: 4,
    }).code,
    'FILTER_MISMATCH'
  );
  assert.equal(
    evaluateEligibility(d, r, profile({ defaultBudget: 500 }), {
      max_spice: 2,
    }).code,
    'FILTER_MISMATCH'
  );
  assert.equal(
    evaluateEligibility(d, r, profile({ defaultBudget: 500 }), {
      cuisine: 'south indian',
    }).eligible,
    true
  );
  assert.equal(
    evaluateEligibility(d, r, profile({ defaultBudget: 500 }), {
      cuisine: 'Chinese',
    }).code,
    'FILTER_MISMATCH'
  );
  assert.equal(
    evaluateEligibility(d, r, profile({ defaultBudget: 500 }), {
      query: 'D0001',
    }).eligible,
    true
  );
  assert.equal(
    evaluateEligibility(d, r, profile({ defaultBudget: 500 }), {
      query: 'D000',
    }).code,
    'FILTER_MISMATCH'
  );
  assert.equal(
    evaluateEligibility(d, r, profile({ defaultBudget: 500 }), {
      query: 'masala',
    }).eligible,
    true
  );

  // Equal coordinates with 10 min prep => ETA 10.
  assert.equal(
    evaluateEligibility(d, r, profile({ lat: r.lat, lng: r.lng }), {
      max_eta: 10,
    }).eligible,
    true
  );
  assert.equal(
    evaluateEligibility(d, r, profile({ lat: r.lat, lng: r.lng }), {
      max_eta: 9,
    }).code,
    'ETA_EXCEEDED'
  );
});

test('priceAndCartTotal computes integer line totals and totals without mutation', () => {
  const items = [
    dish({ id: 'D0001', price: 343, quantity: 2 }),
    dish({ id: 'D0005', price: 286, quantity: 1 }),
  ];
  const snapshot = structuredClone(items);
  const result = priceAndCartTotal(items);

  assert.deepEqual(items, snapshot);
  assert.equal(result.subtotal, 343 * 2 + 286);
  assert.equal(result.total, 972);
  assert.equal(result.item_count, 3);
  assert.equal(result.currency, 'INR');
  assert.deepEqual(
    result.lines.map((line) => line.line_total),
    [686, 286]
  );

  assert.throws(() => priceAndCartTotal([{ price: 10, quantity: 0 }]), RangeError);
  assert.throws(() => priceAndCartTotal([{ price: 10, quantity: -1 }]), RangeError);
  assert.throws(() => priceAndCartTotal([{ price: 10, quantity: 1.5 }]), RangeError);
  assert.throws(() => priceAndCartTotal([{ price: -10, quantity: 1 }]), RangeError);
});

test('Haversine and ETA match known-distance and seeded-coordinate references', () => {
  const equator = haversineKm({ lat: 0, lng: 0 }, { lat: 0, lng: 1 });
  const expectedEquator = referenceHaversineKm({ lat: 0, lng: 0 }, { lat: 0, lng: 1 });
  assert.ok(Math.abs(equator - expectedEquator) < 1e-9);
  assert.ok(Math.abs(equator - 111.19492664455873) < 1e-6);
  assert.equal(haversineKm({ lat: 12.9716, lng: 77.5946 }, { lat: 12.9716, lng: 77.5946 }), 0);

  assert.equal(calculateTravelMinutes(0), 0);
  assert.equal(calculateTravelMinutes(4), 10);
  assert.equal(calculateEta(0, 10), 10);
  assert.equal(calculateEta(4, 10), 20);
  assert.equal(calculateEta(4.01, 10), 21);

  const { restaurants, dishes } = loadCatalogue();
  const center = CITY_CENTERS.Bengaluru;
  const bengaluru = restaurants.filter((row) => row.city === 'Bengaluru');
  const distances = new Map(
    bengaluru.map((row) => [row.id, haversineKm(center, { lat: row.lat, lng: row.lng })])
  );

  let nearest = null;
  let farthest = null;
  for (const row of bengaluru) {
    const expected = referenceHaversineKm(center, { lat: row.lat, lng: row.lng });
    assert.ok(Math.abs(distances.get(row.id) - expected) < 1e-9, row.id);
    if (!nearest || distances.get(row.id) < distances.get(nearest.id)) nearest = row;
    if (!farthest || distances.get(row.id) > distances.get(farthest.id)) farthest = row;
  }
  assert.ok(nearest && farthest);
  assert.notEqual(nearest.id, farthest.id);
  assert.ok(distances.get(nearest.id) < distances.get(farthest.id));

  // Two seeded coordinates independently checked in ETA.
  const r001 = restaurants.find((row) => row.id === 'R001');
  const r019 = restaurants.find((row) => row.id === 'R019');
  const d0001 = dishes.find((row) => row.id === 'D0001');
  const d0464 = dishes.find((row) => row.id === 'D0464');

  for (const [restaurantRow, dishRow] of [
    [r001, d0001],
    [r019, d0464],
  ]) {
    const refDistance = referenceHaversineKm(center, {
      lat: restaurantRow.lat,
      lng: restaurantRow.lng,
    });
    const expectedEta = Math.ceil(refDistance * 2.5) + dishRow.prep_minutes;
    assert.equal(
      calculateEta(
        haversineKm(center, { lat: restaurantRow.lat, lng: restaurantRow.lng }),
        dishRow.prep_minutes
      ),
      expectedEta
    );
  }

  // Known seeded values: R001 D0001 => 31 min from Bengaluru center.
  assert.equal(
    calculateEta(
      haversineKm(center, { lat: r001.lat, lng: r001.lng }),
      d0001.prep_minutes
    ),
    31
  );
});

test('data helper fixtures match curated dataset facts (D0002, D0010)', () => {
  const { restaurants, dishes } = loadCatalogue();
  const r001 = restaurants.find((row) => row.id === 'R001');
  const d0002 = dishes.find((row) => row.id === 'D0002');
  const d0010 = dishes.find((row) => row.id === 'D0010');

  assert.equal(r001.city, 'Bengaluru');
  assert.equal(r001.is_open, true);
  assert.equal(d0002.veg_type, 'nonveg');
  assert.equal(d0010.veg_type, 'veg');
  assert.ok(d0010.allergens.includes('peanut'));
  assert.equal(matchesDiet(d0002, 'veg'), false);
  assert.equal(
    evaluateEligibility(d0010, r001, profile({ allergens: ['peanut'] }), {
      restaurant_id: 'R001',
    }).code,
    'ALLERGEN_CONFLICT'
  );
});

test('rankCandidates is deterministic, stable and does not mutate input', () => {
  const rA = { id: 'R002', name: 'Dosa Express 2', rating: 4.0 };
  const rB = { id: 'R001', name: 'Chaat Hub 1', rating: 4.7 };

  const candidates = [
    { dish: { id: 'D0100', name: 'Masala Dosa', rating: 4.8 }, restaurant: rA, etaMinutes: 20 },
    { dish: { id: 'D0001', name: 'Mysore Masala Dosa', rating: 4.1 }, restaurant: rB, etaMinutes: 31 },
    { dish: { id: 'D0012', name: 'Idli', rating: 4.8 }, restaurant: rB, etaMinutes: 25 },
    { dish: { id: 'D0011', name: 'Medu Vada', rating: 4.8 }, restaurant: rB, etaMinutes: 25 },
  ];
  const originalOrder = candidates.map((candidate) => candidate.dish.id);

  const ranked = rankCandidates(candidates, { query: 'Masala Dosa' });

  // Exact dish name match first even though rating is lower than others.
  assert.equal(ranked[0].dish.id, 'D0100');
  // Then rating descending, ETA ascending, ID ascending.
  assert.deepEqual(
    ranked.map((candidate) => candidate.dish.id),
    ['D0100', 'D0011', 'D0012', 'D0001']
  );
  assert.deepEqual(
    candidates.map((candidate) => candidate.dish.id),
    originalOrder
  );
  assert.deepEqual(
    rankCandidates(candidates, { query: 'Masala Dosa' }).map((c) => c.dish.id),
    ranked.map((c) => c.dish.id)
  );
});
