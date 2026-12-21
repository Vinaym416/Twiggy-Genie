import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { loadCatalogue } from '../../../scripts/inspect-data.js';

const prisma = new PrismaClient();

// Explicit allowlisted snake_case JSON -> camelCase Prisma mappings.
// Restaurant descriptions are intentionally dropped and never written or logged.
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

function restaurantUpdateData(row) {
  const { id, ...data } = restaurantCreateData(row);
  return data;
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

function dishUpdateData(row) {
  const { id, ...data } = dishCreateData(row);
  return data;
}

async function main() {
  const { dataDir, restaurants, dishes } = loadCatalogue();

  // Validate + seed only catalogue tables; never delete unrelated user data.
  await prisma.$transaction(
    async (tx) => {
      for (const row of restaurants) {
        await tx.restaurant.upsert({
          where: { id: row.id },
          create: restaurantCreateData(row),
          update: restaurantUpdateData(row),
        });
      }

      for (const row of dishes) {
        await tx.dish.upsert({
          where: { id: row.id },
          create: dishCreateData(row),
          update: dishUpdateData(row),
        });
      }
    },
    { timeout: 120000, maxWait: 20000 }
  );

  const restaurantIds = restaurants.map((row) => row.id);
  const dishIds = dishes.map((row) => row.id);

  const [
    datasetRestaurants,
    datasetDishes,
    totalRestaurants,
    totalDishes,
    closedCount,
    vegCount,
    nonvegCount,
    eggCount,
    r001,
    d0001,
    r001Expected,
    d0001Expected,
  ] = await Promise.all([
    prisma.restaurant.count({ where: { id: { in: restaurantIds } } }),
    prisma.dish.count({ where: { id: { in: dishIds } } }),
    prisma.restaurant.count(),
    prisma.dish.count(),
    prisma.restaurant.count({ where: { isOpen: false } }),
    prisma.dish.count({ where: { vegType: 'veg' } }),
    prisma.dish.count({ where: { vegType: 'nonveg' } }),
    prisma.dish.count({ where: { vegType: 'egg' } }),
    prisma.restaurant.findUnique({
      where: { id: 'R001' },
      select: { id: true, name: true, city: true },
    }),
    prisma.dish.findUnique({
      where: { id: 'D0001' },
      select: {
        id: true,
        restaurantId: true,
        name: true,
        price: true,
        restaurant: { select: { name: true } },
      },
    }),
    Promise.resolve(restaurants.find((row) => row.id === 'R001')),
    Promise.resolve(dishes.find((row) => row.id === 'D0001')),
  ]);

  const spotCheckPassed =
    Boolean(r001 && d0001 && r001Expected && d0001Expected) &&
    r001.name === r001Expected.name &&
    r001.city === r001Expected.city &&
    d0001.name === d0001Expected.name &&
    d0001.price === d0001Expected.price &&
    d0001.restaurantId === d0001Expected.restaurant_id &&
    d0001.restaurant?.name === r001Expected.name;

  const checks = {
    seededRestaurants120: datasetRestaurants === restaurants.length,
    seededDishes3000: datasetDishes === dishes.length,
    closed9: closedCount === 9,
    veg2032: vegCount === 2032,
    nonveg775: nonvegCount === 775,
    egg193: eggCount === 193,
    spotCheckR001D0001: spotCheckPassed,
  };

  console.log(
    JSON.stringify(
      {
        dataDir,
        seeded: {
          restaurants: restaurants.length,
          dishes: dishes.length,
        },
        database: {
          datasetRestaurants,
          datasetDishes,
          totalRestaurants,
          totalDishes,
          closedCount,
          vegCount,
          nonvegCount,
          eggCount,
        },
        spotCheck: {
          R001: r001,
          D0001: d0001,
        },
        checks,
        descriptions: 'dropped at import (not stored)',
      },
      null,
      2
    )
  );

  const failed = Object.entries(checks)
    .filter(([, ok]) => !ok)
    .map(([name]) => name);

  if (failed.length > 0) {
    throw new Error(`Seed verification failed: ${failed.join(', ')}`);
  }
}

try {
  await main();
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
