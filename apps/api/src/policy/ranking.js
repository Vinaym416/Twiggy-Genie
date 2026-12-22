function compareStrings(a, b) {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function ratingOf(dish) {
  const value = Number(dish?.rating ?? 0);
  return Number.isFinite(value) ? value : 0;
}

function etaOf(candidate) {
  const value = Number(candidate?.etaMinutes ?? candidate?.eta_minutes ?? 0);
  return Number.isFinite(value) ? value : 0;
}

function isExactMatch(candidate, query, queryLower) {
  if (!query) return false;
  const dish = candidate.dish ?? candidate;
  const restaurant = candidate.restaurant ?? {};
  return [dish.name, restaurant.name, dish.id, restaurant.id].some(
    (value) => typeof value === 'string' && value.toLowerCase() === queryLower
  );
}

// Deterministic ranking for already-eligible candidates:
// exact dish/restaurant name or ID match first, then dish rating descending,
// ETA ascending, dish ID ascending, restaurant ID ascending. Does not mutate.
export function rankCandidates(candidates, filters = {}) {
  if (!Array.isArray(candidates)) {
    throw new TypeError('candidates must be an array');
  }

  const query = typeof filters?.query === 'string' ? filters.query.trim() : '';
  const queryLower = query.toLowerCase();

  return [...candidates].sort((a, b) => {
    const dishA = a.dish ?? a;
    const dishB = b.dish ?? b;
    const restaurantA = a.restaurant ?? {};
    const restaurantB = b.restaurant ?? {};

    const exactDiff =
      Number(isExactMatch(a, query, queryLower)) -
      Number(isExactMatch(b, query, queryLower));
    if (exactDiff !== 0) return -exactDiff;

    const ratingDiff = ratingOf(dishB) - ratingOf(dishA);
    if (ratingDiff !== 0) return ratingDiff;

    const etaDiff = etaOf(a) - etaOf(b);
    if (etaDiff !== 0) return etaDiff;

    const dishIdDiff = compareStrings(String(dishA.id ?? ''), String(dishB.id ?? ''));
    if (dishIdDiff !== 0) return dishIdDiff;

    return compareStrings(String(restaurantA.id ?? ''), String(restaurantB.id ?? ''));
  });
}
