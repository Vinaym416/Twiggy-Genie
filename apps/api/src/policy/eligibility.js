import { dishVegType, matchesDiet } from './diet.js';
import { calculateEta, haversineKm } from './eta.js';
import { normalizeAllergen, normalizeCity } from './normalization.js';
import { excludedAllergens, normalizeProfile } from './profile.js';

function ok() {
  return { eligible: true, code: null, message: null };
}

function deny(code, message) {
  return { eligible: false, code, message };
}

function restaurantIsOpen(restaurant) {
  return (restaurant?.isOpen ?? restaurant?.is_open) === true;
}

function dishPrepMinutes(dish) {
  return dish?.prepMinutes ?? dish?.prep_minutes;
}

function dishSpiceLevel(dish) {
  return dish?.spiceLevel ?? dish?.spice_level;
}

function matchesQuery(dish, restaurant, query) {
  if (typeof query !== 'string') return true;
  const raw = query.trim();
  if (!raw) return true;

  // Only exact ID equality matches IDs; no arbitrary substring ID resolution.
  if (dish.id === raw || restaurant.id === raw) return true;

  const needle = raw.toLowerCase();
  return [dish.name, restaurant.name, restaurant.cuisine].some(
    (value) => typeof value === 'string' && value.toLowerCase().includes(needle)
  );
}

// Pure eligibility guard. Evaluates trusted internal rows plus validated
// filters; combines profile and request rules without ever loosening the
// stored profile.
export function evaluateEligibility(dish, restaurant, profileInput, filters = {}) {
  if (!dish || typeof dish !== 'object' || !restaurant || typeof restaurant !== 'object') {
    return deny('VALIDATION_FAILED', 'Dish and restaurant are required');
  }

  const profile = normalizeProfile(profileInput);

  if (normalizeCity(restaurant.city) !== profile.city) {
    return deny('CITY_MISMATCH', 'Restaurant is outside the profile city');
  }

  if (filters.restaurant_id != null && restaurant.id !== filters.restaurant_id) {
    return deny('FILTER_MISMATCH', 'Restaurant does not match restaurant_id');
  }

  if (!restaurantIsOpen(restaurant)) {
    return deny('RESTAURANT_CLOSED', 'Restaurant is currently closed');
  }

  if (!matchesDiet(dish, profile.diet)) {
    return deny('DIET_CONFLICT', 'Dish does not match the profile diet');
  }

  if (filters.diet != null && !matchesDiet(dish, filters.diet)) {
    return deny('DIET_CONFLICT', 'Dish does not match the requested diet');
  }

  if (filters.veg === true && dishVegType(dish) !== 'veg') {
    return deny('DIET_CONFLICT', 'Only vegetarian dishes were requested');
  }

  const exclusions = excludedAllergens(profile, filters.allergens ?? []);
  if (exclusions.unknown.length > 0) {
    return deny(
      'ALLERGEN_UNVERIFIED',
      'Allergen restrictions include terms not represented by the dataset'
    );
  }

  // Missing or unrecognized dish allergen data must never be assumed safe.
  if (!Array.isArray(dish.allergens)) {
    return deny('ALLERGEN_UNVERIFIED', 'Dish allergen data is unavailable');
  }

  const dishAllergens = [];
  for (const raw of dish.allergens) {
    const canonical = normalizeAllergen(raw);
    if (!canonical) {
      return deny('ALLERGEN_UNVERIFIED', 'Dish allergen data cannot be verified');
    }
    if (!dishAllergens.includes(canonical)) dishAllergens.push(canonical);
  }

  const conflict = dishAllergens.find((allergen) => exclusions.known.includes(allergen));
  if (conflict) {
    return deny('ALLERGEN_CONFLICT', `The requested dish contains ${conflict}.`);
  }

  const price = dish.price;
  if (!Number.isInteger(price) || price < 0) {
    return deny('VALIDATION_FAILED', 'Dish price is invalid');
  }

  const quantity = filters.quantity ?? 1;
  if (!Number.isInteger(quantity) || quantity < 1) {
    return deny('VALIDATION_FAILED', 'Quantity is invalid');
  }

  if (filters.max_price != null && price > filters.max_price) {
    return deny('BUDGET_EXCEEDED', 'Dish price exceeds max_price');
  }

  const effectiveMaxTotal = filters.max_total ?? profile.budget;
  if (effectiveMaxTotal != null && price * quantity > effectiveMaxTotal) {
    return deny('BUDGET_EXCEEDED', 'Dish total exceeds the applicable budget');
  }

  const spiceLevel = dishSpiceLevel(dish);
  if (filters.min_spice != null && spiceLevel < filters.min_spice) {
    return deny('FILTER_MISMATCH', 'Dish is below min_spice');
  }
  if (filters.max_spice != null && spiceLevel > filters.max_spice) {
    return deny('FILTER_MISMATCH', 'Dish is above max_spice');
  }

  if (
    filters.min_rating != null &&
    !(typeof restaurant.rating === 'number' && restaurant.rating >= filters.min_rating)
  ) {
    return deny('FILTER_MISMATCH', 'Restaurant rating is below min_rating');
  }

  if (filters.cuisine != null) {
    const restaurantCuisine = String(restaurant.cuisine ?? '').trim().toLowerCase();
    const requestedCuisine = String(filters.cuisine).trim().toLowerCase();
    if (restaurantCuisine !== requestedCuisine) {
      return deny('FILTER_MISMATCH', 'Restaurant cuisine does not match');
    }
  }

  if (!matchesQuery(dish, restaurant, filters.query)) {
    return deny('FILTER_MISMATCH', 'Dish does not match the search query');
  }

  if (filters.max_eta != null) {
    const prepMinutes = dishPrepMinutes(dish);
    if (
      typeof prepMinutes !== 'number' ||
      !Number.isFinite(prepMinutes) ||
      prepMinutes < 0 ||
      typeof profile.lat !== 'number' ||
      typeof profile.lng !== 'number' ||
      typeof restaurant.lat !== 'number' ||
      typeof restaurant.lng !== 'number'
    ) {
      return deny('ETA_EXCEEDED', 'ETA cannot be verified');
    }

    let etaMinutes;
    try {
      const distanceKm = haversineKm(
        { lat: profile.lat, lng: profile.lng },
        { lat: restaurant.lat, lng: restaurant.lng }
      );
      etaMinutes = calculateEta(distanceKm, prepMinutes);
    } catch {
      return deny('ETA_EXCEEDED', 'ETA cannot be verified');
    }

    if (etaMinutes > filters.max_eta) {
      return deny('ETA_EXCEEDED', 'Dish ETA exceeds max_eta');
    }
  }

  return ok();
}
