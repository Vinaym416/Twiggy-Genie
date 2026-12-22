import test from 'node:test';
import assert from 'node:assert/strict';
import {
  effectiveConstraints,
  emptyConstraints,
  evaluateCart,
  isConstraintEmpty,
  mergeConstraints,
  normalizeActiveConstraints,
  strictestDiet,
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
  price: 343,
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

function item(dishOverrides = {}, quantity = 1, restaurantOverrides = {}) {
  const r = restaurant(restaurantOverrides);
  return {
    dish: dish(dishOverrides),
    restaurant: r,
    quantity,
  };
}

test('strictestDiet and mergeConstraints only tighten active restrictions', () => {
  assert.equal(strictestDiet('nonveg', 'eggetarian'), 'eggetarian');
  assert.equal(strictestDiet('veg', 'jain'), 'jain');
  assert.equal(strictestDiet('nonveg', null, undefined), 'nonveg');
  assert.equal(strictestDiet(), null);

  const merged = mergeConstraints(
    {
      diet: 'veg',
      allergens: ['peanut'],
      max_price: 400,
      max_total: 700,
      max_eta: 45,
      min_spice: 1,
      max_spice: 4,
      min_rating: 4.0,
    },
    {
      diet: 'jain',
      allergens: ['milk', 'peanuts'],
      max_price: 500,
      max_total: 900,
      max_eta: 60,
      min_spice: 2,
      max_spice: 5,
      min_rating: 4.5,
      veg: true,
    }
  );

  assert.deepEqual(merged, {
    diet: 'jain',
    allergens: ['dairy', 'peanut'],
    max_price: 400,
    max_total: 700,
    max_eta: 45,
    min_spice: 2,
    max_spice: 4,
    min_rating: 4.5,
    veg: true,
  });

  assert.deepEqual(normalizeActiveConstraints(emptyConstraints()), emptyConstraints());
  assert.equal(isConstraintEmpty(emptyConstraints()), true);
  assert.equal(isConstraintEmpty(merged), false);

  const effective = effectiveConstraints(
    profile({ diet: 'eggetarian', allergens: ['milk'] }),
    { diet: 'veg', allergens: ['peanuts'], max_eta: 40 }
  );
  assert.equal(effective.diet, 'veg');
  assert.deepEqual(effective.allergens, ['dairy', 'peanut']);
  assert.equal(effective.max_eta, 40);
  assert.equal(effective.max_total, null);
});

test('evaluateCart treats default budget as an approval threshold, not a hard cap', () => {
  const evaluation = evaluateCart({
    profile: profile({ defaultBudget: 500 }),
    items: [item({ price: 343 }, 6)],
    constraints: emptyConstraints(),
  });

  assert.equal(evaluation.total, 2058);
  assert.equal(evaluation.default_budget, 500);
  assert.equal(evaluation.over_budget, true);
  assert.equal(evaluation.explicit_cap_exceeded, false);
  assert.equal(evaluation.checkout_eligible, true);
  assert.equal(evaluation.eta_minutes, 10);
  assert.equal(evaluation.lines[0].eligible, true);
  assert.deepEqual(
    evaluation.warnings.map((warning) => warning.code),
    ['BUDGET_APPROVAL_REQUIRED']
  );
});

test('evaluateCart blocks on explicit max_total, diet conflicts and empty carts', () => {
  const overCap = evaluateCart({
    profile: profile({ defaultBudget: 3000 }),
    items: [item({ price: 343 }, 6)],
    constraints: { max_total: 2000 },
  });
  assert.equal(overCap.total, 2058);
  assert.equal(overCap.explicit_cap_exceeded, true);
  assert.equal(overCap.checkout_eligible, false);
  assert.deepEqual(
    overCap.warnings.map((warning) => warning.code),
    ['BUDGET_EXCEEDED']
  );

  const dietConflict = evaluateCart({
    profile: profile({ diet: 'veg' }),
    items: [item({ id: 'D0002', vegType: 'nonveg', price: 286 })],
    constraints: emptyConstraints(),
  });
  assert.equal(dietConflict.lines[0].eligible, false);
  assert.equal(dietConflict.lines[0].code, 'DIET_CONFLICT');
  assert.equal(dietConflict.checkout_eligible, false);
  assert.deepEqual(
    dietConflict.warnings.map((warning) => warning.code),
    ['DIET_CONFLICT']
  );

  const empty = evaluateCart({
    profile: profile(),
    items: [],
    constraints: emptyConstraints(),
  });
  assert.equal(empty.subtotal, 0);
  assert.equal(empty.total, 0);
  assert.equal(empty.eta_minutes, null);
  assert.equal(empty.restaurant, null);
  assert.equal(empty.over_budget, false);
  assert.equal(empty.checkout_eligible, false);
  assert.deepEqual(
    empty.warnings.map((warning) => warning.code),
    ['EMPTY_CART']
  );
});
