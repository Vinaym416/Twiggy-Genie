import { Prisma } from '@prisma/client';

function mapRow(row) {
  return {
    dish: {
      id: row.dishId,
      restaurantId: row.dishRestaurantId,
      name: row.dishName,
      vegType: row.vegType,
      jainFriendly: row.jainFriendly,
      spiceLevel: row.spiceLevel,
      allergens: row.allergens,
      price: row.price,
      prepMinutes: row.prepMinutes,
      rating: row.dishRating,
    },
    restaurant: {
      id: row.restaurantId,
      name: row.restaurantName,
      city: row.restaurantCity,
      cuisine: row.cuisine,
      lat: row.lat,
      lng: row.lng,
      rating: row.restaurantRating,
      openHours: row.openHours,
      isOpen: row.isOpen,
      priceBand: row.priceBand,
    },
  };
}

export function createCatalogueRepository({ db }) {
  // Read-only SQL JOIN restricted to the profile city (and optionally one
  // exact restaurant ID). raw_description is never selected.
  async function findCandidateDishes({ city, restaurantId } = {}) {
    const restaurantFilter = restaurantId
      ? Prisma.sql`AND d.restaurant_id = ${restaurantId}`
      : Prisma.empty;

    const rows = await db.$queryRaw(Prisma.sql`
      SELECT
        d.id AS "dishId",
        d.restaurant_id AS "dishRestaurantId",
        d.name AS "dishName",
        d.veg_type::text AS "vegType",
        d.jain_friendly AS "jainFriendly",
        d.spice_level AS "spiceLevel",
        d.allergens AS "allergens",
        d.price AS "price",
        d.prep_minutes AS "prepMinutes",
        d.rating AS "dishRating",
        r.id AS "restaurantId",
        r.name AS "restaurantName",
        r.city::text AS "restaurantCity",
        r.cuisine AS "cuisine",
        r.lat AS "lat",
        r.lng AS "lng",
        r.rating AS "restaurantRating",
        r.open_hours AS "openHours",
        r.is_open AS "isOpen",
        r.price_band AS "priceBand"
      FROM dishes d
      INNER JOIN restaurants r ON r.id = d.restaurant_id
      WHERE r.city::text = ${city}
        ${restaurantFilter}
      ORDER BY d.id ASC
    `);

    return rows.map(mapRow);
  }

  return { findCandidateDishes };
}
