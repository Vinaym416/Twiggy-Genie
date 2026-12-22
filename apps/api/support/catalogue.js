import { loadCatalogue } from '../../../scripts/inspect-data.js';
import { assertTestDatabase } from './db-setup.js';

function restaurantCreateData(row) {
  return {
    id: row.id,
    name: row.name,
    city: row.city,
    cuisine: row.cuisine,
    lat: row.lat,
    lng: row.lng,
    rating: row.rating,
    openHours: row.open_hours,
    isOpen: row.is_open,
    priceBand: row.price_band,
  };
}

function dishCreateData(row) {
  return {
    id: row.id,
    restaurantId: row.restaurant_id,
    name: row.name,
    vegType: row.veg_type,
    jainFriendly: row.jain_friendly,
    spiceLevel: row.spice_level,
    allergens: row.allergens,
    price: row.price,
    prepMinutes: row.prep_minutes,
    rating: row.rating,
  };
}

// Seed only the isolated test database catalogue. Requires restaurants and
// dishes to be empty or partially seeded; never touches users/orders.
export async function ensureCatalogueSeeded(db) {
  // Never seed fixtures into the dev/user database; tests must use twiggy_test
  // or an explicitly designated demo database.
  assertTestDatabase();

  const [restaurantCount, dishCount] = await Promise.all([
    db.restaurant.count(),
    db.dish.count(),
  ]);
  if (restaurantCount >= 120 && dishCount >= 3000) return;

  const { restaurants, dishes } = loadCatalogue();
  await db.$transaction(
    async (tx) => {
      for (const row of restaurants) {
        const data = restaurantCreateData(row);
        await tx.restaurant.upsert({
          where: { id: row.id },
          create: data,
          update: { ...data, id: undefined },
        });
      }
      for (const row of dishes) {
        const data = dishCreateData(row);
        await tx.dish.upsert({
          where: { id: row.id },
          create: data,
          update: { ...data, id: undefined },
        });
      }
    },
    { timeout: 120000, maxWait: 20000 }
  );
}
