import {
  normalizeAllergen,
  normalizeDiet,
} from '../policy/normalization.js';
import {
  effectiveConstraints,
  strictestDiet,
} from './constraints.js';
import { classifyIntent } from './rules-planner.js';

const UUID_PATTERN =
  /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const DISH_ID_PATTERN = /\bD\d{4}\b/gi;
const RESTAURANT_ID_PATTERN = /\bR\d{3}\b/gi;

function isPlainObject(value) {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.getPrototypeOf(value) === Object.prototype
  );
}

function dedupe(values) {
  return [...new Set(values)];
}

function minDefined(...values) {
  const present = values.filter((value) => value != null);
  return present.length > 0 ? Math.min(...present) : undefined;
}

function maxDefined(...values) {
  const present = values.filter((value) => value != null);
  return present.length > 0 ? Math.max(...present) : undefined;
}

function idsFromText(text, pattern) {
  const matches = typeof text === 'string' ? text.match(pattern) : null;
  return new Set((matches ?? []).map((value) => value.toUpperCase()));
}

export function extractOutputIds(payload) {
  const dishIds = [];
  const restaurantIds = [];
  const orderIds = [];

  if (!isPlainObject(payload)) {
    return { dishIds, restaurantIds, orderIds };
  }
  if (typeof payload.order_id === 'string') orderIds.push(payload.order_id);
  if (payload.restaurant && typeof payload.restaurant.id === 'string') {
    restaurantIds.push(payload.restaurant.id);
  }
  if (typeof payload.restaurant_id === 'string') {
    restaurantIds.push(payload.restaurant_id);
  }
  if (Array.isArray(payload.restaurants)) {
    for (const restaurant of payload.restaurants) {
      if (typeof restaurant?.id === 'string') restaurantIds.push(restaurant.id);
      if (Array.isArray(restaurant?.dishes)) {
        for (const dish of restaurant.dishes) {
          if (typeof dish?.id === 'string') dishIds.push(dish.id);
        }
      }
    }
  }
  if (Array.isArray(payload.items)) {
    for (const item of payload.items) {
      if (typeof item?.id === 'string' && /^D\d{4}$/i.test(item.id)) {
        dishIds.push(item.id.toUpperCase());
      }
      if (typeof item?.restaurant_id === 'string') {
        restaurantIds.push(item.restaurant_id);
      }
    }
  }
  return {
    dishIds: dedupe(dishIds),
    restaurantIds: dedupe(restaurantIds),
    orderIds: dedupe(orderIds),
  };
}

function applyConstraintsToItemFilters(
  args,
  { profile, constraints, includeCuisine = true }
) {
  const effective = effectiveConstraints(profile, constraints);
  const merged = { ...args };

  const modelDiet = typeof args.diet === 'string' ? normalizeDiet(args.diet) : null;
  const diet = strictestDiet(effective.diet, modelDiet);
  if (diet) merged.diet = diet;

  const modelAllergens = Array.isArray(args.allergens)
    ? args.allergens.map((value) => normalizeAllergen(value)).filter(Boolean)
    : [];
  const allergens = dedupe([
    ...modelAllergens,
    ...effective.excludedAllergens,
  ]);
  if (allergens.length > 0) merged.allergens = allergens;

  if (effective.maxTotal != null) {
    merged.max_total = minDefined(args.max_total, effective.maxTotal);
  }
  if (effective.maxEta != null) {
    merged.max_eta = minDefined(args.max_eta, effective.maxEta);
  }
  if (effective.minSpice != null) {
    merged.min_spice = maxDefined(args.min_spice, effective.minSpice);
  }
  if (effective.maxSpice != null) {
    merged.max_spice = minDefined(args.max_spice, effective.maxSpice);
  }
  if (diet === 'veg' || diet === 'jain' || merged.veg === true) {
    merged.veg = true;
  }
  if (includeCuisine && effective.preferredCuisine) {
    merged.cuisine = effective.preferredCuisine;
  }
  if (effective.quantity > 1) {
    merged.quantity = maxDefined(args.quantity, effective.quantity);
  }
  return merged;
}

function applyConstraintsToCart(args, { profile, constraints, state }) {
  const effective = effectiveConstraints(profile, constraints);
  const merged = { ...args };
  const modelConstraints = isPlainObject(args.constraints)
    ? { ...args.constraints }
    : {};

  const modelDiet =
    typeof modelConstraints.diet === 'string'
      ? normalizeDiet(modelConstraints.diet)
      : null;
  const diet = strictestDiet(effective.diet, modelDiet);
  if (diet) modelConstraints.diet = diet;

  const modelAllergens = Array.isArray(modelConstraints.allergens)
    ? modelConstraints.allergens
        .map((value) => normalizeAllergen(value))
        .filter(Boolean)
    : [];
  const allergens = dedupe([...modelAllergens, ...effective.excludedAllergens]);
  if (allergens.length > 0) modelConstraints.allergens = allergens;

  if (effective.maxEta != null) {
    modelConstraints.max_eta = minDefined(
      modelConstraints.max_eta,
      effective.maxEta
    );
  }
  // Spice preferences are conversational and use latest-value semantics, while
  // persisted cart constraints can only tighten. Do not copy min/max spice into
  // the cart so a follow-up such as "less spicy" can adjust the preference.
  delete modelConstraints.min_spice;
  delete modelConstraints.max_spice;
  if (diet === 'veg' || diet === 'jain') modelConstraints.veg = true;

  if (Object.keys(modelConstraints).length > 0) {
    merged.constraints = modelConstraints;
  } else {
    delete merged.constraints;
  }

  if (effective.maxTotal != null) {
    merged.max_total = minDefined(args.max_total, effective.maxTotal);
  }
  if (effective.quantity > 1 && merged.operation !== 'clear') {
    merged.quantity = maxDefined(args.quantity, effective.quantity);
  }
  if (
    Number.isInteger(state?.lastCartVersion) &&
    state.lastCartVersion >= 0
  ) {
    merged.expected_cart_version = state.lastCartVersion;
  }
  return merged;
}

function reject(code, message) {
  return {
    allowed: false,
    error: { code, message, retryable: false },
  };
}

// Runtime policy applied to every model-proposed tool call before MCP dispatch.
export function enforceToolPolicy({
  name,
  args,
  profile,
  constraints,
  state,
  userText,
  known = {},
}) {
  if (!isPlainObject(args)) {
    return reject('INVALID_ARGUMENTS', 'Tool arguments must be an object.');
  }

  const knownDishIds = new Set(
    [...(known.dishIds ?? [])].map((id) => String(id).toUpperCase())
  );
  const knownRestaurantIds = new Set(
    [...(known.restaurantIds ?? [])].map((id) => String(id).toUpperCase())
  );
  const knownOrderIds = new Set(
    [...(known.orderIds ?? [])].map((id) => String(id).toLowerCase())
  );
  const explicitDishIds = idsFromText(userText, DISH_ID_PATTERN);
  const explicitRestaurantIds = idsFromText(userText, RESTAURANT_ID_PATTERN);
  const explicitOrderIds = idsFromText(userText, UUID_PATTERN);
  for (const id of explicitDishIds) knownDishIds.add(id);
  for (const id of explicitRestaurantIds) knownRestaurantIds.add(id);
  for (const id of explicitOrderIds) knownOrderIds.add(id.toLowerCase());
  if (typeof state?.lastOrderId === 'string') {
    knownOrderIds.add(state.lastOrderId.toLowerCase());
  }
  for (const id of state?.lastCandidateIds ?? []) {
    if (typeof id === 'string' && /^D\d{4}$/i.test(id)) {
      knownDishIds.add(id.toUpperCase());
    }
  }

  switch (name) {
    case 'search_restaurants': {
      const merged = applyConstraintsToItemFilters(args, {
        profile,
        constraints,
      });
      if (
        typeof merged.restaurant_id === 'string' &&
        !knownRestaurantIds.has(merged.restaurant_id.toUpperCase())
      ) {
        return reject(
          'RESTAURANT_NOT_CANDIDATE',
          'Use a restaurant id from a previous search result or the user message.'
        );
      }
      if (typeof merged.restaurant_id === 'string') {
        merged.restaurant_id = merged.restaurant_id.toUpperCase();
      }
      return { allowed: true, args: merged };
    }

    case 'get_menu': {
      const restaurantId =
        typeof args.restaurant_id === 'string'
          ? args.restaurant_id.toUpperCase()
          : '';
      if (!knownRestaurantIds.has(restaurantId)) {
        return reject(
          'RESTAURANT_NOT_CANDIDATE',
          'Use a restaurant id from a previous search result or the user message.'
        );
      }
      const { restaurant_id: _ignored, cuisine: _cuisineIgnored, ...rest } = args;
      const merged = applyConstraintsToItemFilters(rest, {
        profile,
        constraints,
        includeCuisine: false,
      });
      delete merged.cuisine;
      return { allowed: true, args: { ...merged, restaurant_id: restaurantId } };
    }

    case 'add_to_cart': {
      const operation = args.operation ?? 'add';
      const intent = classifyIntent(userText ?? '');
      if (!['order', 'cart_edit', 'quantity_adjust', 'usual'].includes(intent)) {
        return reject(
          'ORDER_INTENT_REQUIRED',
          'Only add or change cart items when the user explicitly asks to order or edit the cart; search-only requests must not mutate the cart.'
        );
      }
      if (
        operation === 'clear' &&
        !/\b(?:clear|empty|reset)\b/i.test(userText ?? '') &&
        !/\b(?:start\s+over|remove\s+everything|delete\s+all)\b/i.test(
          userText ?? ''
        )
      ) {
        return reject(
          'EXPLICIT_CLEAR_REQUIRED',
          'Only clear the cart when the user explicitly asks to clear it.'
        );
      }
      if (operation !== 'clear') {
        const dishId =
          typeof args.dish_id === 'string' ? args.dish_id.toUpperCase() : '';
        if (!knownDishIds.has(dishId)) {
          return reject(
            'DISH_NOT_CANDIDATE',
            'Use a dish id from a search or menu result, an existing cart line, or the user message.'
          );
        }
      }
      if (args.replacement_dish_id != null) {
        const replacement =
          typeof args.replacement_dish_id === 'string'
            ? args.replacement_dish_id.toUpperCase()
            : '';
        if (!knownDishIds.has(replacement)) {
          return reject(
            'DISH_NOT_CANDIDATE',
            'Replacement dish must be an eligible candidate id.'
          );
        }
      }
      const normalizedArgs = { ...args };
      if (typeof normalizedArgs.dish_id === 'string') {
        normalizedArgs.dish_id = normalizedArgs.dish_id.toUpperCase();
      }
      if (typeof normalizedArgs.replacement_dish_id === 'string') {
        normalizedArgs.replacement_dish_id =
          normalizedArgs.replacement_dish_id.toUpperCase();
      }
      const merged = applyConstraintsToCart(normalizedArgs, {
        profile,
        constraints,
        state,
      });
      return { allowed: true, args: merged };
    }

    case 'view_cart':
    case 'preview_order':
      return { allowed: true, args: {} };

    case 'track_order': {
      const orderId =
        typeof args.order_id === 'string' ? args.order_id.toLowerCase() : '';
      if (!knownOrderIds.has(orderId)) {
        return reject(
          'ORDER_NOT_KNOWN',
          'Use an order id from the user message, a previous tool result, or the latest owned order.'
        );
      }
      return { allowed: true, args: { order_id: orderId } };
    }

    case 'cancel_order': {
      if (!/\b(?:cancel|stop)\b/i.test(userText ?? '')) {
        return reject(
          'EXPLICIT_CANCEL_REQUIRED',
          'Only call cancel_order when the user explicitly asks to cancel.'
        );
      }
      const orderId =
        typeof args.order_id === 'string' ? args.order_id.toLowerCase() : '';
      if (!knownOrderIds.has(orderId)) {
        return reject(
          'ORDER_NOT_KNOWN',
          'Use an order id from the user message, a previous tool result, or the latest owned order.'
        );
      }
      return { allowed: true, args: { order_id: orderId } };
    }

    default:
      return reject('TOOL_NOT_ALLOWED', 'That tool is not available.');
  }
}
