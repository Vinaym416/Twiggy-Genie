import { evaluateEligibility } from './eligibility.js';
import { calculateEta, haversineKm } from './eta.js';
import { normalizeAllergen, normalizeDiet } from './normalization.js';
import { excludedAllergens, normalizeProfile } from './profile.js';

export const MAX_LINE_QUANTITY = 50;
export const MAX_CART_QUANTITY = 50;

// Used only for cart line checks so the saved profile budget is treated as a
// checkout threshold (over_budget), never as a hard add/set ceiling.
const NO_TOTAL_CAP = Number.MAX_SAFE_INTEGER;

const DIET_STRICTNESS = {
  nonveg: 0,
  eggetarian: 1,
  veg: 2,
  jain: 3,
};

function asFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function minDefined(a, b) {
  const values = [a, b].filter((value) => value != null);
  return values.length > 0 ? Math.min(...values) : null;
}

function maxDefined(a, b) {
  const values = [a, b].filter((value) => value != null);
  return values.length > 0 ? Math.max(...values) : null;
}

export function emptyConstraints() {
  return {
    diet: null,
    allergens: [],
    max_price: null,
    max_total: null,
    max_eta: null,
    min_spice: null,
    max_spice: null,
    min_rating: null,
    veg: null,
  };
}

export function normalizeActiveConstraints(input) {
  const base = emptyConstraints();
  if (!input || typeof input !== 'object') return base;

  const diet = input.diet == null ? null : normalizeDiet(input.diet);
  const allergens = Array.isArray(input.allergens)
    ? [...new Set(input.allergens.map(normalizeAllergen).filter(Boolean))]
    : [];

  return {
    diet: diet && Object.hasOwn(DIET_STRICTNESS, diet) ? diet : null,
    allergens,
    max_price: asFiniteNumber(input.max_price),
    max_total: asFiniteNumber(input.max_total),
    max_eta: asFiniteNumber(input.max_eta),
    min_spice: asFiniteNumber(input.min_spice),
    max_spice: asFiniteNumber(input.max_spice),
    min_rating: asFiniteNumber(input.min_rating),
    veg: input.veg === true ? true : null,
  };
}

// The four diets form a strictness chain: jain > veg > eggetarian > nonveg.
// Intended to compare profile/request restrictions without ever loosening one.
export function strictestDiet(...diets) {
  let result = null;
  for (const raw of diets.flat()) {
    if (raw == null) continue;
    const diet = normalizeDiet(raw);
    if (!Object.hasOwn(DIET_STRICTNESS, diet)) continue;
    if (result === null || DIET_STRICTNESS[diet] > DIET_STRICTNESS[result]) {
      result = diet;
    }
  }
  return result;
}

// Merges active cart constraints monotonically: allergens are unioned, diets
// take the strictest value and numeric bounds can only tighten. max_total is
// handled by the cart service because widening it is rejected explicitly.
export function mergeConstraints(existingInput = {}, incomingInput = {}) {
  const existing = normalizeActiveConstraints(existingInput);
  const incoming = normalizeActiveConstraints(incomingInput);

  return {
    diet: strictestDiet(existing.diet, incoming.diet),
    allergens: [...new Set([...existing.allergens, ...incoming.allergens])].sort(),
    max_price: minDefined(existing.max_price, incoming.max_price),
    max_total: existing.max_total,
    max_eta: minDefined(existing.max_eta, incoming.max_eta),
    min_spice: maxDefined(existing.min_spice, incoming.min_spice),
    max_spice: minDefined(existing.max_spice, incoming.max_spice),
    min_rating: maxDefined(existing.min_rating, incoming.min_rating),
    veg: existing.veg === true || incoming.veg === true ? true : null,
  };
}

export function isConstraintEmpty(input) {
  const normalized = normalizeActiveConstraints(input);
  return (
    normalized.diet == null &&
    normalized.allergens.length === 0 &&
    normalized.max_price == null &&
    normalized.max_total == null &&
    normalized.max_eta == null &&
    normalized.min_spice == null &&
    normalized.max_spice == null &&
    normalized.min_rating == null &&
    normalized.veg == null
  );
}

// Effective constraints shown to clients combine current profile rules with
// persisted active cart constraints.
export function effectiveConstraints(profileInput, activeInput) {
  const profile = normalizeProfile(profileInput);
  const active = normalizeActiveConstraints(activeInput);
  const exclusions = excludedAllergens(profile, active.allergens);

  return {
    diet: strictestDiet(profile.diet, active.diet),
    allergens: [...new Set([...exclusions.known, ...exclusions.unknown])].sort(),
    max_total: active.max_total,
    max_price: active.max_price,
    max_eta: active.max_eta,
    min_spice: active.min_spice,
    max_spice: active.max_spice,
    min_rating: active.min_rating,
    veg: active.veg,
  };
}

function calculateLineEta(profile, dish, restaurant) {
  try {
    const coordinates = [
      profile.lat,
      profile.lng,
      restaurant?.lat,
      restaurant?.lng,
    ];
    if (
      !coordinates.every(
        (value) => typeof value === 'number' && Number.isFinite(value)
      )
    ) {
      return null;
    }
    const distanceKm = haversineKm(
      { lat: profile.lat, lng: profile.lng },
      { lat: restaurant.lat, lng: restaurant.lng }
    );
    return calculateEta(distanceKm, dish.prepMinutes ?? dish.prep_minutes);
  } catch {
    return null;
  }
}

export function evaluateCartLine({
  dish,
  restaurant,
  profileInput,
  constraintsInput,
  quantity,
}) {
  const profile = normalizeProfile(profileInput);
  const active = normalizeActiveConstraints(constraintsInput);

  const evaluation = evaluateEligibility(dish, restaurant, profile, {
    diet: active.diet ?? undefined,
    veg: active.veg === true ? true : undefined,
    allergens: active.allergens,
    max_price: active.max_price ?? undefined,
    // Never use the saved default budget as a hard cart-mutation limit.
    max_total: active.max_total ?? NO_TOTAL_CAP,
    max_eta: active.max_eta ?? undefined,
    min_spice: active.min_spice ?? undefined,
    max_spice: active.max_spice ?? undefined,
    min_rating: active.min_rating ?? undefined,
    quantity,
  });

  const price = dish?.price;
  const lineTotal =
    Number.isInteger(price) &&
    price >= 0 &&
    Number.isInteger(quantity) &&
    quantity >= 1
      ? price * quantity
      : null;

  return {
    eligible: evaluation.eligible,
    code: evaluation.code,
    message: evaluation.message,
    etaMinutes: calculateLineEta(profile, dish, restaurant),
    lineTotal,
  };
}

export function evaluateCart({
  profile: profileInput,
  items = [],
  constraints: constraintsInput,
} = {}) {
  const profile = normalizeProfile(profileInput);
  const active = normalizeActiveConstraints(constraintsInput);
  const lines = [];

  for (const item of items) {
    const quantity = item.quantity;
    const dish = item.dish;
    const restaurant = item.restaurant;
    const result = evaluateCartLine({
      dish,
      restaurant,
      profileInput: profile,
      constraintsInput: active,
      quantity,
    });
    lines.push({
      itemId: item.itemId ?? null,
      dish,
      restaurant,
      quantity,
      price: dish?.price ?? null,
      line_total: result.lineTotal,
      eta_minutes: result.etaMinutes,
      eligible: result.eligible,
      code: result.code,
      message: result.message,
    });
  }

  const subtotal = lines.reduce(
    (sum, line) => sum + (line.line_total ?? 0),
    0
  );
  const total = subtotal;
  const defaultBudget = profile.defaultBudget ?? profile.budget ?? null;
  const overBudget = defaultBudget != null && total > defaultBudget;
  const capExceeded = active.max_total != null && total > active.max_total;
  const allLinesEligible = lines.every((line) => line.eligible);

  const warnings = [];
  const addWarning = (code, message) => {
    if (code && !warnings.some((warning) => warning.code === code)) {
      warnings.push({ code, message });
    }
  };

  if (lines.length === 0) {
    addWarning('EMPTY_CART', 'Cart is empty');
  }
  for (const line of lines) {
    if (!line.eligible) addWarning(line.code, line.message);
  }
  if (capExceeded) {
    addWarning(
      'BUDGET_EXCEEDED',
      `Cart total ${total} exceeds explicit max_total ${active.max_total}`
    );
  }
  if (overBudget) {
    addWarning(
      'BUDGET_APPROVAL_REQUIRED',
      `Cart total ${total} exceeds default budget ${defaultBudget}`
    );
  }

  const etaValues = lines
    .map((line) => line.eta_minutes)
    .filter((value) => typeof value === 'number');
  const etaMinutes =
    lines.length === 0
      ? null
      : etaValues.length === lines.length
        ? Math.max(...etaValues)
        : null;

  return {
    lines,
    subtotal,
    total,
    currency: 'INR',
    item_count: lines.reduce((sum, line) => sum + line.quantity, 0),
    default_budget: defaultBudget,
    over_budget: overBudget,
    explicit_cap_exceeded: capExceeded,
    checkout_eligible:
      lines.length > 0 && allLinesEligible && !capExceeded,
    eta_minutes: etaMinutes,
    restaurant: lines[0]?.restaurant ?? null,
    warnings,
  };
}
