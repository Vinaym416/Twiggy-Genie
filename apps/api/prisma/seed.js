import 'dotenv/config';
import { PrismaClient, Prisma } from '@prisma/client';
import { loadCatalogue } from '../../../scripts/inspect-data.js';

const prisma = new PrismaClient();
const CHUNK_SIZE = 500;

// Explicit allowlisted snake_case JSON -> database columns. Restaurant
// descriptions are intentionally dropped and never written or logged.
function chunks(items, size) {
  const result = [];
  for (let index = 0; index < items.length; index += size) {
    result.push(items.slice(index, index + size));
  }
  return result;
}

function allergenArraySql(allergens) {
  return allergens.length === 0
    ? Prisma.sql`ARRAY[]::TEXT[]`
    : Prisma.sql`ARRAY[${Prisma.join(allergens)}]::TEXT[]`;
}

// Batched INSERT ... ON CONFLICT keeps seeding fast and atomic on remote
// PostgreSQL (including Neon), where thousands of sequential interactive
// transaction round-trips can exceed the transaction timeout.
async function upsertRestaurants(tx, restaurants) {
  for (const batch of chunks(restaurants, CHUNK_SIZE)) {
    const rows = Prisma.join(
      batch.map(
        (row) => Prisma.sql`(
          ${row.id}, ${row.name}, ${row.city}::"City", ${row.cuisine},
          ${row.lat}, ${row.lng}, ${row.rating}, ${row.open_hours},
          ${row.is_open}, ${row.price_band}
        )`
      ),
      ', '
    );

    await tx.$executeRaw`
      INSERT INTO "restaurants" (
        "id", "name", "city", "cuisine", "lat", "lng", "rating",
        "open_hours", "is_open", "price_band"
      )
      VALUES ${rows}
      ON CONFLICT ("id") DO UPDATE SET
        "name" = EXCLUDED."name",
        "city" = EXCLUDED."city",
        "cuisine" = EXCLUDED."cuisine",
        "lat" = EXCLUDED."lat",
        "lng" = EXCLUDED."lng",
        "rating" = EXCLUDED."rating",
        "open_hours" = EXCLUDED."open_hours",
        "is_open" = EXCLUDED."is_open",
        "price_band" = EXCLUDED."price_band"
    `;
  }
}

async function upsertDishes(tx, dishes) {
  for (const batch of chunks(dishes, CHUNK_SIZE)) {
    const rows = Prisma.join(
      batch.map(
        (row) => Prisma.sql`(
          ${row.id}, ${row.restaurant_id}, ${row.name},
          ${row.veg_type}::"VegType", ${row.jain_friendly}, ${row.spice_level},
          ${allergenArraySql(row.allergens)}, ${row.price},
          ${row.prep_minutes}, ${row.rating}
        )`
      ),
      ', '
    );

    await tx.$executeRaw`
      INSERT INTO "dishes" (
        "id", "restaurant_id", "name", "veg_type", "jain_friendly",
        "spice_level", "allergens", "price", "prep_minutes", "rating"
      )
      VALUES ${rows}
      ON CONFLICT ("id") DO UPDATE SET
        "restaurant_id" = EXCLUDED."restaurant_id",
        "name" = EXCLUDED."name",
        "veg_type" = EXCLUDED."veg_type",
        "jain_friendly" = EXCLUDED."jain_friendly",
        "spice_level" = EXCLUDED."spice_level",
        "allergens" = EXCLUDED."allergens",
        "price" = EXCLUDED."price",
        "prep_minutes" = EXCLUDED."prep_minutes",
        "rating" = EXCLUDED."rating"
    `;
  }
}

async function main() {
  const { dataDir, restaurants, dishes } = loadCatalogue();

  // Validate + seed only catalogue tables; never delete unrelated user data.
  await prisma.$transaction(
    async (tx) => {
      await upsertRestaurants(tx, restaurants);
      await upsertDishes(tx, dishes);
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
