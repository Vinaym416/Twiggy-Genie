// Explicit response allowlists. Never spread raw rows and never include
// restaurant raw descriptions.

export function toRestaurantDto(restaurant) {
  return {
    id: restaurant.id,
    name: restaurant.name,
    city: restaurant.city,
    cuisine: restaurant.cuisine,
    rating: restaurant.rating,
    is_open: restaurant.isOpen,
  };
}

export function toDishDto(candidate) {
  const { dish } = candidate;
  return {
    id: dish.id,
    restaurant_id: dish.restaurantId,
    name: dish.name,
    veg_type: dish.vegType,
    jain_friendly: dish.jainFriendly,
    spice_level: dish.spiceLevel,
    allergens: [...dish.allergens],
    price: dish.price,
    prep_minutes: dish.prepMinutes,
    rating: dish.rating,
    eta_minutes: candidate.etaMinutes,
  };
}
