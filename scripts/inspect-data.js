import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { z } from 'zod';

// Repo-relative default so seeding works on any OS/host checkout; override
// with DATA_DIR when the git-ignored dataset lives elsewhere.
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DATA_DIR =
  process.env.DATA_DIR || path.join(REPO_ROOT, 'data', 'twiggy_genie_v1');

const CITY_VALUES = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'];
const VEG_TYPES = ['veg', 'egg', 'nonveg'];

const trimmedString = z
  .string()
  .min(1)
  .refine((value) => value === value.trim(), 'must not have leading/trailing whitespace');

const restaurantSchema = z
  .object({
    id: z.string().regex(/^R\d{3}$/, 'expected R### id'),
    name: trimmedString,
    city: z.enum(CITY_VALUES),
    cuisine: trimmedString,
    // Untrusted marketing text: validated as a string only, never logged or exposed.
    description: z.string(),
    lat: z.number().finite().min(-90).max(90),
    lng: z.number().finite().min(-180).max(180),
    rating: z.number().finite().min(0).max(5),
    open_hours: z.string().regex(/^\d{2}:\d{2}-\d{2}:\d{2}$/, 'expected HH:MM-HH:MM'),
    is_open: z.boolean(),
    price_band: z.number().int().min(1).max(4),
  })
  .strict();

const dishSchema = z
  .object({
    id: z.string().regex(/^D\d{4}$/, 'expected D#### id'),
    restaurant_id: z.string().regex(/^R\d{3}$/, 'expected R### restaurant_id'),
    name: trimmedString,
    veg_type: z.enum(VEG_TYPES),
    jain_friendly: z.boolean(),
    spice_level: z.number().int().min(0).max(5),
    allergens: z
      .array(trimmedString)
      .refine((items) => new Set(items).size === items.length, 'duplicate allergens'),
    price: z.number().int().min(0),
    prep_minutes: z.number().int().min(0),
    rating: z.number().finite().min(0).max(5),
  })
  .strict();

function readJson(filePath) {
  if (!fs.existsSync(filePath)) {
    throw new Error(`Missing dataset file: ${filePath}`);
  }
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (err) {
    throw new Error(`Invalid JSON in ${filePath}: ${err.message}`);
  }
}

function parseRows(schema, rows, label) {
  if (!Array.isArray(rows)) {
    throw new Error(`${label}s JSON must be an array`);
  }

  const errors = [];
  const parsed = [];

  rows.forEach((row, index) => {
    const result = schema.safeParse(row);
    if (result.success) {
      parsed.push(result.data);
      return;
    }

    const rowId =
      row && typeof row === 'object' && typeof row.id === 'string' ? ` ${row.id}` : '';
    for (const issue of result.error.issues) {
      const field = issue.path.join('.') || '(root)';
      const message = field === 'description' ? 'invalid description (content omitted)' : issue.message;
      errors.push(`${label}[${index}${rowId}] ${field}: ${message}`);
    }
  });

  if (errors.length > 0) {
    const preview = errors.slice(0, 20).join('\n- ');
    const extra = errors.length > 20 ? `\n- ...and ${errors.length - 20} more` : '';
    throw new Error(`Dataset validation failed:\n- ${preview}${extra}`);
  }

  return parsed;
}

export function loadCatalogue(dataDir = DATA_DIR) {
  const baseDir = path.resolve(dataDir);
  const restaurants = parseRows(
    restaurantSchema,
    readJson(path.join(baseDir, 'restaurants.json')),
    'restaurant'
  );
  const dishes = parseRows(
    dishSchema,
    readJson(path.join(baseDir, 'dishes.json')),
    'dish'
  );

  const restaurantIds = new Set(restaurants.map((row) => row.id));
  if (restaurantIds.size !== restaurants.length) {
    throw new Error('Duplicate restaurant ids found in restaurants.json');
  }

  const dishIds = new Set(dishes.map((row) => row.id));
  if (dishIds.size !== dishes.length) {
    throw new Error('Duplicate dish ids found in dishes.json');
  }

  const orphanDishes = dishes.filter((row) => !restaurantIds.has(row.restaurant_id));
  if (orphanDishes.length > 0) {
    throw new Error(
      `Found ${orphanDishes.length} dish(es) referencing unknown restaurant ids`
    );
  }

  return { dataDir: baseDir, restaurants, dishes };
}

function countBy(rows, fn) {
  const counts = {};
  for (const row of rows) {
    const key = String(fn(row));
    counts[key] = (counts[key] || 0) + 1;
  }
  return counts;
}

function range(rows, fn) {
  if (rows.length === 0) return null;
  const values = rows.map(fn);
  return { min: Math.min(...values), max: Math.max(...values) };
}

export function inspectCatalogue(dataDir = DATA_DIR) {
  const { dataDir: resolvedDir, restaurants, dishes } = loadCatalogue(dataDir);

  const dishesPerRestaurant = countBy(dishes, (dish) => dish.restaurant_id);
  const restaurantsById = new Map(restaurants.map((row) => [row.id, row]));
  const perRestaurantCounts = restaurants.map(
    (restaurant) => dishesPerRestaurant[restaurant.id] || 0
  );
  const not25 = restaurants.filter(
    (restaurant) => (dishesPerRestaurant[restaurant.id] || 0) !== 25
  );
  const closed = restaurants.filter((restaurant) => !restaurant.is_open).length;
  const veg = dishes.filter((dish) => dish.veg_type === 'veg').length;
  const nonveg = dishes.filter((dish) => dish.veg_type === 'nonveg').length;
  const egg = dishes.filter((dish) => dish.veg_type === 'egg').length;

  const r001 = restaurantsById.get('R001');
  const d0001 = dishes.find((dish) => dish.id === 'D0001');

  const summary = {
    dataDir: resolvedDir,
    validation: 'passed',
    restaurants: {
      count: restaurants.length,
      byCity: countBy(restaurants, (row) => row.city),
      byCuisine: countBy(restaurants, (row) => row.cuisine),
      open: restaurants.length - closed,
      closed,
      priceBands: countBy(restaurants, (row) => row.price_band),
      ratingRange: range(restaurants, (row) => row.rating),
      latRange: range(restaurants, (row) => row.lat),
      lngRange: range(restaurants, (row) => row.lng),
      descriptionsPresent: restaurants.filter(
        (row) => typeof row.description === 'string' && row.description.trim().length > 0
      ).length,
      descriptionHandling: 'validated as strings, not printed, dropped at seed',
      r001: r001 ? { id: r001.id, name: r001.name, city: r001.city } : null,
    },
    dishes: {
      count: dishes.length,
      byVegType: countBy(dishes, (row) => row.veg_type),
      jainFriendly: countBy(dishes, (row) => row.jain_friendly),
      bySpiceLevel: countBy(dishes, (row) => row.spice_level),
      byAllergen: countBy(dishes.flatMap((row) => row.allergens), (value) => value),
      priceRange: range(dishes, (row) => row.price),
      prepMinutesRange: range(dishes, (row) => row.prep_minutes),
      ratingRange: range(dishes, (row) => row.rating),
      dishesPerRestaurant: {
        min: perRestaurantCounts.length ? Math.min(...perRestaurantCounts) : 0,
        max: perRestaurantCounts.length ? Math.max(...perRestaurantCounts) : 0,
        restaurantsNotWith25: not25.map((row) => row.id),
      },
      d0001: d0001
        ? {
            id: d0001.id,
            restaurant_id: d0001.restaurant_id,
            restaurantName: restaurantsById.get(d0001.restaurant_id)?.name ?? null,
            name: d0001.name,
            price: d0001.price,
          }
        : null,
    },
    integrity: {
      duplicateRestaurantIds: restaurants.length - new Set(restaurants.map((r) => r.id)).size,
      duplicateDishIds: dishes.length - new Set(dishes.map((d) => d.id)).size,
      orphanDishes: dishes.filter((d) => !restaurantsById.has(d.restaurant_id)).length,
    },
    expectedChecks: {
      restaurants120: restaurants.length === 120,
      dishes3000: dishes.length === 3000,
      closed9: closed === 9,
      veg2032: veg === 2032,
      nonveg775: nonveg === 775,
      egg193: egg === 193,
    },
  };

  return summary;
}

const isMainModule =
  Boolean(process.argv[1]) && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMainModule) {
  try {
    const summary = inspectCatalogue();
    console.log(JSON.stringify(summary, null, 2));

    const failedChecks = Object.entries(summary.expectedChecks)
      .filter(([, ok]) => !ok)
      .map(([name]) => name);

    if (failedChecks.length > 0) {
      console.error(`Expected dataset checks failed: ${failedChecks.join(', ')}`);
      process.exitCode = 1;
    }
  } catch (err) {
    console.error(err.message);
    process.exitCode = 1;
  }
}
