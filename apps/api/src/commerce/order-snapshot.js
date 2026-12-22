import { hashToken } from '../auth/tokens.js';
import {
  effectiveConstraints,
  emptyConstraints,
  evaluateCart,
  normalizeActiveConstraints,
} from '../policy/cart.js';
import { normalizeCity } from '../policy/normalization.js';
import { normalizeProfile } from '../policy/profile.js';
import { cartItemsToWorking } from './cart-service.js';

const SNAPSHOT_SCHEMA_VERSION = 1;

function restaurantSnapshot(restaurant) {
  if (!restaurant) return null;
  return {
    id: restaurant.id,
    name: restaurant.name,
    city: normalizeCity(restaurant.city) ?? restaurant.city,
    cuisine: restaurant.cuisine,
    lat: restaurant.lat,
    lng: restaurant.lng,
    rating: restaurant.rating,
    open_hours: restaurant.openHours,
    is_open: restaurant.isOpen,
    price_band: restaurant.priceBand,
  };
}

function itemSnapshot(line, restaurantId) {
  const dish = line.dish;
  return {
    dish_id: dish.id,
    restaurant_id: restaurantId,
    name: dish.name,
    price: dish.price,
    quantity: line.quantity,
    line_total: line.line_total,
    veg_type: dish.vegType,
    jain_friendly: dish.jainFriendly,
    spice_level: dish.spiceLevel,
    allergens: Array.isArray(dish.allergens) ? [...dish.allergens] : [],
    prep_minutes: dish.prepMinutes,
    rating: dish.rating,
    eta_minutes: line.eta_minutes,
  };
}

// Builds the exact checkout snapshot from current authoritative rows. The hash
// binds cart version/items/prices/restaurant/ETA, profile address/rules and
// active constraints. Both preview and place use this same function.
export function buildOrderSnapshot(profileInput, cart, constraintsInput) {
  const profile = normalizeProfile(profileInput);
  const activeConstraints = normalizeActiveConstraints(constraintsInput);
  const evaluation = evaluateCart({
    profile: profileInput,
    items: cartItemsToWorking(cart),
    constraints: activeConstraints,
  });
  const constraints = effectiveConstraints(profileInput, activeConstraints);
  const restaurant = restaurantSnapshot(evaluation.restaurant);
  const items = evaluation.lines.map((line) =>
    itemSnapshot(line, restaurant?.id ?? null)
  );

  const payload = {
    schema_version: SNAPSHOT_SCHEMA_VERSION,
    cart_id: cart.id,
    cart_version: cart.version,
    restaurant,
    items,
    subtotal: evaluation.subtotal,
    total: evaluation.total,
    currency: evaluation.currency,
    item_count: evaluation.item_count,
    eta_minutes: evaluation.eta_minutes,
    constraints,
    active_constraints: activeConstraints,
    default_budget: evaluation.default_budget,
    over_budget: evaluation.over_budget,
    explicit_cap_exceeded: evaluation.explicit_cap_exceeded,
    warnings: evaluation.warnings,
    profile: {
      diet: profile.diet,
      allergens: [...profile.allergens],
      city: profile.city,
      default_budget: profile.defaultBudget,
      address: profile.address,
      lat: profile.lat,
      lng: profile.lng,
    },
    address: {
      address: profile.address,
      city: profile.city,
      lat: profile.lat,
      lng: profile.lng,
    },
  };

  const snapshotHash = hashToken(JSON.stringify(payload));
  const snapshot = {
    ...payload,
    snapshot_hash: snapshotHash,
  };

  return {
    snapshot,
    snapshotHash,
    evaluation,
    constraints,
    activeConstraints: activeConstraints ?? emptyConstraints(),
  };
}
