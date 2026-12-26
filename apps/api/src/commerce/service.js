import { HttpError } from '../auth/errors.js';
import { evaluateEligibility } from '../policy/eligibility.js';
import { calculateEta, haversineKm } from '../policy/eta.js';
import { excludedAllergens, normalizeProfile } from '../policy/profile.js';
import { rankCandidates } from '../policy/ranking.js';
import { toDishDto, toRestaurantDto } from './dto.js';
import { createCatalogueRepository } from './repository.js';
import { createCartService } from './cart-service.js';
import { createCheckoutService } from './checkout-service.js';
import { createOrderService } from './order-service.js';
import { decodeCursor, encodeCursor } from './validation.js';
import { suggestMeals } from './meal-suggestions.js';

const SEARCH_DEFAULT_LIMIT = 10;
const SEARCH_DISHES_PER_RESTAURANT = 5;
const MENU_DEFAULT_LIMIT = 25;

function buildSuggestions() {
  return [
    'Try relaxing price, ETA, spice or rating filters.',
    'Try a different search term or cuisine.',
  ];
}

function buildFilterSummary(profile, filters, exclusions, defaultLimit) {
  return {
    city: profile.city,
    diet: profile.diet,
    requested_diet: filters.diet ?? null,
    veg: filters.veg ?? null,
    allergens_excluded: exclusions.known,
    unknown_allergens: exclusions.unknown,
    query: filters.query ?? null,
    cuisine: filters.cuisine ?? null,
    restaurant_id: filters.restaurant_id ?? null,
    max_price: filters.max_price ?? null,
    max_total: filters.max_total ?? profile.budget ?? null,
    explicit_max_total: filters.max_total ?? null,
    quantity: filters.quantity ?? 1,
    min_rating: filters.min_rating ?? null,
    max_eta: filters.max_eta ?? null,
    min_spice: filters.min_spice ?? null,
    max_spice: filters.max_spice ?? null,
    limit: filters.limit ?? defaultLimit,
  };
}

function assertProfileLocation(profile) {
  if (
    typeof profile.lat !== 'number' ||
    typeof profile.lng !== 'number' ||
    !Number.isFinite(profile.lat) ||
    !Number.isFinite(profile.lng)
  ) {
    throw new HttpError(400, 'VALIDATION_FAILED', 'profile: missing coordinates');
  }
}

function withEta(profile, dish, restaurant) {
  const distanceKm = haversineKm(
    { lat: profile.lat, lng: profile.lng },
    { lat: restaurant.lat, lng: restaurant.lng }
  );
  return {
    dish,
    restaurant,
    etaMinutes: calculateEta(distanceKm, dish.prepMinutes),
  };
}

export function createCommerceService({
  db,
  now = () => new Date(),
  repository = createCatalogueRepository({ db }),
}) {
  const cart = createCartService({ db, now });
  const checkout = createCheckoutService({ db, now });
  const orders = createOrderService({ db, now });
  async function search(rawProfile, rawFilters = {}) {
    const profile = normalizeProfile(rawProfile);
    assertProfileLocation(profile);

    const filters = {
      ...rawFilters,
      allergens: rawFilters.allergens ?? [],
      quantity: rawFilters.quantity ?? 1,
    };

    // Repository restricts city and joins restaurant rows before safety checks.
    const rows = await repository.findCandidateDishes({ city: profile.city });
    const exclusions = excludedAllergens(profile, filters.allergens);

    // Safety/eligibility is applied before any ranking.
    const eligible = [];
    for (const { dish, restaurant } of rows) {
      const evaluation = evaluateEligibility(dish, restaurant, profile, filters);
      if (!evaluation.eligible) continue;
      eligible.push(withEta(profile, dish, restaurant));
    }

    const ranked = rankCandidates(eligible, filters);

    // Group into restaurants; each restaurant exposes up to five top dishes.
    const groups = new Map();
    for (const candidate of ranked) {
      const restaurantId = candidate.restaurant.id;
      if (!groups.has(restaurantId)) {
        groups.set(restaurantId, {
          restaurant: candidate.restaurant,
          dishes: [],
        });
      }
      const group = groups.get(restaurantId);
      if (group.dishes.length < SEARCH_DISHES_PER_RESTAURANT) {
        group.dishes.push(candidate);
      }
    }

    const allRestaurants = [...groups.values()];
    const offset = decodeCursor(filters.cursor);
    const limit = filters.limit ?? SEARCH_DEFAULT_LIMIT;
    const page = allRestaurants.slice(offset, offset + limit);
    const nextOffset = offset + page.length;
    const nextCursor =
      nextOffset < allRestaurants.length ? encodeCursor(nextOffset) : null;

    const filterSummary = buildFilterSummary(
      profile,
      filters,
      exclusions,
      SEARCH_DEFAULT_LIMIT
    );

    if (allRestaurants.length === 0) {
      return {
        ok: true,
        restaurants: [],
        next_cursor: null,
        filter_summary: filterSummary,
        reason: 'NO_MATCHES',
        suggestions: buildSuggestions(),
      };
    }

    return {
      ok: true,
      restaurants: page.map((group) => ({
        ...toRestaurantDto(group.restaurant),
        dishes: group.dishes.map(toDishDto),
      })),
      next_cursor: nextCursor,
      filter_summary: filterSummary,
    };
  }

  async function getMenu(rawProfile, restaurantId, rawFilters = {}) {
    if (typeof restaurantId !== 'string' || !/^R\d{3}$/.test(restaurantId)) {
      throw new HttpError(400, 'VALIDATION_FAILED', 'restaurant_id: expected R### id');
    }

    const profile = normalizeProfile(rawProfile);
    assertProfileLocation(profile);

    const filters = {
      ...rawFilters,
      allergens: rawFilters.allergens ?? [],
      quantity: rawFilters.quantity ?? 1,
    };

    const rows = await repository.findCandidateDishes({
      city: profile.city,
      restaurantId,
    });

    if (rows.length === 0) {
      throw new HttpError(404, 'NOT_FOUND', 'Restaurant not found');
    }

    const restaurant = rows[0].restaurant;
    if (restaurant.isOpen !== true) {
      throw new HttpError(409, 'RESTAURANT_CLOSED', 'Restaurant is currently closed');
    }

    const exclusions = excludedAllergens(profile, filters.allergens);
    const eligible = [];
    for (const { dish } of rows) {
      const evaluation = evaluateEligibility(dish, { ...restaurant }, profile, filters);
      if (!evaluation.eligible) continue;
      eligible.push(withEta(profile, dish, restaurant));
    }

    const ranked = rankCandidates(eligible, filters);
    const offset = decodeCursor(filters.cursor);
    const limit = filters.limit ?? MENU_DEFAULT_LIMIT;
    const page = ranked.slice(offset, offset + limit);
    const nextOffset = offset + page.length;
    const nextCursor = nextOffset < ranked.length ? encodeCursor(nextOffset) : null;

    const filterSummary = buildFilterSummary(
      profile,
      filters,
      exclusions,
      MENU_DEFAULT_LIMIT
    );

    const base = {
      ok: true,
      restaurant: toRestaurantDto(restaurant),
      items: page.map(toDishDto),
      next_cursor: ranked.length === 0 ? null : nextCursor,
      filter_summary: filterSummary,
    };

    if (ranked.length === 0) {
      return {
        ...base,
        reason: 'NO_MATCHES',
        suggestions: buildSuggestions(),
      };
    }

    return base;
  }

  return {
    search,
    getMenu,
    suggestMeals: (profile) => suggestMeals(profile, repository, now()),
    getCart: cart.getCart,
    mutateCart: cart.mutateCart,
    previewOrder: checkout.previewOrder,
    placeOrder: checkout.placeOrder,
    listOrders: orders.listOrders,
    getOrder: orders.getOrder,
    cancelOrder: orders.cancelOrder,
  };
}
