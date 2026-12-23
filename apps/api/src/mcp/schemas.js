import { z } from 'zod';
import {
  ALLERGEN_VALUES,
  DIET_VALUES,
  normalizeAllergen,
  normalizeDiet,
} from '../policy/normalization.js';

export const MCP_TOOL_NAMES = Object.freeze([
  'search_restaurants',
  'get_menu',
  'add_to_cart',
  'view_cart',
  'preview_order',
  'place_order',
  'track_order',
  'cancel_order',
]);

const RESTAURANT_ID_PATTERN = /^R\d{3}$/;
const DISH_ID_PATTERN = /^D\d{4}$/;
const ORDER_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const dietSchema = z.preprocess(normalizeDiet, z.enum(DIET_VALUES));
const allergenSchema = z.preprocess(normalizeAllergen, z.enum(ALLERGEN_VALUES));

const queryTextSchema = (max) => z.string().trim().min(1).max(max).optional();
const restaurantIdSchema = z
  .string()
  .regex(RESTAURANT_ID_PATTERN, 'expected R### id');
const dishIdSchema = z.string().regex(DISH_ID_PATTERN, 'expected D#### id');
const maxPriceSchema = z.number().int().min(0).max(1_000_000);
const maxTotalSchema = z.number().int().min(1).max(1_000_000);
const quantitySchema = z.number().int().min(1).max(50);
const minRatingSchema = z.number().finite().min(0).max(5);
const maxEtaSchema = z.number().int().min(0).max(1440);
const spiceSchema = z.number().int().min(0).max(5);
const limitSchema = z.number().int().min(1).max(50);
const cursorSchema = z.string().trim().min(1).max(512);

const allergensInputSchema = z
  .array(allergenSchema)
  .max(50)
  .default([])
  .describe(
    'Allergens to exclude in addition to profile allergens: gluten, tree_nut, peanut, soy, dairy, egg, shellfish. Aliases such as peanuts/soya are normalized; unknown terms are rejected.'
  );

// Plain ZodObject inputs are required by the v1 SDK's JSON Schema conversion.
// Cross-field rules (spice ranges, conditional dish_id/replacement rules) are
// enforced in handlers by the existing commerce validation helpers.
const itemFilterShape = {
  query: queryTextSchema(100).describe(
    'Optional text matched against dish name, restaurant name, cuisine or exact dish/restaurant id.'
  ),
  veg: z
    .boolean()
    .optional()
    .describe('Optional vegetarian-only filter; never relaxes a veg/jain profile.'),
  diet: dietSchema
    .optional()
    .describe(
      'Optional conversational diet: veg, jain, eggetarian or nonveg. Combined with the stricter profile diet; aliases like vegetarian are accepted.'
    ),
  allergens: allergensInputSchema,
  max_price: maxPriceSchema
    .optional()
    .describe('Maximum price per dish in integer INR.'),
  max_total: maxTotalSchema
    .optional()
    .describe(
      'Total ceiling in integer INR including quantity. Saved profile budget is the default when omitted.'
    ),
  quantity: quantitySchema
    .default(1)
    .describe('Quantity used for total price checks; defaults to 1.'),
  min_rating: minRatingSchema
    .optional()
    .describe('Minimum restaurant rating from 0 to 5.'),
  max_eta: maxEtaSchema
    .optional()
    .describe('Maximum estimated delivery time in minutes (0-1440).'),
  min_spice: spiceSchema
    .optional()
    .describe('Minimum dish spice level from 0 to 5.'),
  max_spice: spiceSchema
    .optional()
    .describe('Maximum dish spice level from 0 to 5.'),
  limit: limitSchema
    .optional()
    .describe('Page size from 1 to 50 (search defaults to 10, menu to 25).'),
  cursor: cursorSchema
    .optional()
    .describe('Opaque next_cursor value returned by a previous call.'),
};

export const searchRestaurantsInputSchema = z
  .object({
    ...itemFilterShape,
    cuisine: queryTextSchema(80).describe(
      'Optional exact cuisine name filter (case-insensitive).'
    ),
    restaurant_id: restaurantIdSchema
      .optional()
      .describe('Optional R### restaurant id filter.'),
  })
  .strict();

export const getMenuInputSchema = z
  .object({
    ...itemFilterShape,
    restaurant_id: restaurantIdSchema.describe(
      'Required R### restaurant id whose menu should be listed.'
    ),
  })
  .strict();

const cartConstraintsInputSchema = z
  .object({
    diet: dietSchema
      .optional()
      .describe('Additional conversational diet restriction; merged strictly.'),
    veg: z
      .boolean()
      .optional()
      .describe('When true, restrict the cart to vegetarian dishes.'),
    allergens: z
      .array(allergenSchema)
      .max(50)
      .optional()
      .describe(
        'Additional allergens to exclude (gluten, tree_nut, peanut, soy, dairy, egg, shellfish); unioned with profile and existing cart allergens.'
      ),
    max_price: maxPriceSchema
      .optional()
      .describe('Maximum price per dish in integer INR.'),
    max_eta: maxEtaSchema
      .optional()
      .describe('Maximum estimated delivery time in minutes.'),
    min_spice: spiceSchema
      .optional()
      .describe('Minimum dish spice level from 0 to 5.'),
    max_spice: spiceSchema
      .optional()
      .describe('Maximum dish spice level from 0 to 5.'),
    min_rating: minRatingSchema
      .optional()
      .describe('Minimum restaurant rating from 0 to 5.'),
  })
  .strict();

export const addToCartInputSchema = z
  .object({
    dish_id: dishIdSchema
      .optional()
      .describe(
        'D#### dish id to add/set/remove/replace. Required for all operations except clear.'
      ),
    quantity: quantitySchema
      .optional()
      .describe(
        'Integer quantity 1-50. For add (increment) and set, defaults to 1 when omitted; for replace, omitting retains the existing line quantity.'
      ),
    operation: z
      .enum(['add', 'set', 'remove', 'replace', 'clear'])
      .default('add')
      .describe(
        'Cart operation: add increments (default), set sets total line quantity, remove deletes the line, replace atomically swaps dish_id to replacement_dish_id, clear empties the cart and resets active constraints.'
      ),
    replacement_dish_id: dishIdSchema
      .optional()
      .describe(
        'New D#### dish id for replace only; must differ from dish_id and not already be in the cart.'
      ),
    constraints: cartConstraintsInputSchema
      .optional()
      .describe(
        'Optional additional constraints merged monotonically with profile and persisted cart constraints.'
      ),
    max_total: maxTotalSchema
      .optional()
      .describe(
        'Explicit total ceiling in integer INR including quantities. Cannot be widened without clear.'
      ),
    expected_cart_version: z
      .number()
      .int()
      .min(0)
      .max(1_000_000)
      .optional()
      .describe(
        'Expected current cart version; stale versions fail with CART_CHANGED.'
      ),
    request_id: z
      .string()
      .trim()
      .min(1)
      .max(128)
      .optional()
      .describe(
        'Optional client idempotency key; repeating the same request_id returns the current cart without applying the mutation twice.'
      ),
  })
  .strict();

export const emptyInputSchema = z.object({}).strict();

export const placeOrderInputSchema = z
  .object({
    confirmation_id: z
      .string()
      .trim()
      .min(1)
      .max(512)
      .describe(
        'Opaque confirmation_id from the latest preview_order (or rotated RECONFIRM_REQUIRED stage) for the authenticated user.'
      ),
    accept_budget_overage: z
      .boolean()
      .optional()
      .describe(
        'Must be true to acknowledge a displayed total above the saved default budget; never permits exceeding an explicit max_total.'
      ),
  })
  .strict();

const orderIdInputShape = {
  order_id: z
    .string()
    .regex(ORDER_ID_PATTERN, 'expected UUID')
    .describe('Owned order UUID returned by place_order or order history.'),
};

export const trackOrderInputSchema = z.object(orderIdInputShape).strict();
export const cancelOrderInputSchema = z.object(orderIdInputShape).strict();

// ---------------------------------------------------------------------------
// Output schemas
// ---------------------------------------------------------------------------

const errorOutputSchema = z
  .object({
    code: z.string(),
    message: z.string(),
    retryable: z.boolean(),
  })
  .strict();

const restaurantOutputSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    city: z.string(),
    cuisine: z.string(),
    rating: z.number(),
    is_open: z.boolean(),
  })
  .strict();

const dishOutputFields = {
  id: z.string(),
  restaurant_id: z.string(),
  name: z.string(),
  veg_type: z.string(),
  jain_friendly: z.boolean(),
  spice_level: z.number().int(),
  allergens: z.array(z.string()),
  price: z.number(),
  prep_minutes: z.number(),
  rating: z.number(),
  eta_minutes: z.number(),
};

const dishOutputSchema = z.object(dishOutputFields).strict();

const cartItemOutputSchema = z
  .object({
    ...dishOutputFields,
    quantity: z.number().int(),
    line_total: z.number(),
    blocked: z.boolean(),
    block_reason: z.string().nullable(),
    block_message: z.string().nullable(),
  })
  .strict();

const searchRestaurantOutputSchema = z
  .object({
    ...restaurantOutputSchema.shape,
    dishes: z.array(dishOutputSchema),
  })
  .strict();

const filterSummaryOutputSchema = z
  .object({
    city: z.string().nullable(),
    diet: z.string().nullable(),
    requested_diet: z.string().nullable(),
    veg: z.boolean().nullable(),
    allergens_excluded: z.array(z.string()),
    unknown_allergens: z.array(z.string()),
    query: z.string().nullable(),
    cuisine: z.string().nullable(),
    restaurant_id: z.string().nullable(),
    max_price: z.number().nullable(),
    max_total: z.number().nullable(),
    explicit_max_total: z.number().nullable(),
    quantity: z.number(),
    min_rating: z.number().nullable(),
    max_eta: z.number().nullable(),
    min_spice: z.number().nullable(),
    max_spice: z.number().nullable(),
    limit: z.number(),
  })
  .strict();

const constraintsOutputSchema = z
  .object({
    diet: z.string().nullable(),
    allergens: z.array(z.string()),
    max_total: z.number().nullable(),
    max_price: z.number().nullable(),
    max_eta: z.number().nullable(),
    min_spice: z.number().nullable(),
    max_spice: z.number().nullable(),
    min_rating: z.number().nullable(),
    veg: z.boolean().nullable(),
  })
  .strict();

const warningOutputSchema = z
  .object({
    code: z.string(),
    message: z.string(),
  })
  .strict();

const cartOutputFields = {
  cart_id: z.string(),
  version: z.number().int(),
  restaurant: restaurantOutputSchema.nullable(),
  items: z.array(cartItemOutputSchema),
  subtotal: z.number(),
  total: z.number(),
  currency: z.string(),
  eta_minutes: z.number().nullable(),
  constraints: constraintsOutputSchema,
  default_budget: z.number().nullable(),
  over_budget: z.boolean(),
  checkout_eligible: z.boolean(),
  warnings: z.array(warningOutputSchema),
};

const previewOutputFields = {
  ...cartOutputFields,
  confirmation_id: z.string(),
  expires_at: z.string(),
  approval_stage: z.enum(['INITIAL', 'SECOND']),
  approvals_remaining: z.number().int(),
  snapshot_hash: z.string(),
};

function outputObject(shape) {
  const optionalShape = {};
  for (const [key, schema] of Object.entries(shape)) {
    optionalShape[key] = schema.optional();
  }
  return z
    .object({
      ok: z.boolean(),
      error: errorOutputSchema.optional(),
      ...optionalShape,
    })
    .strict();
}

export const searchRestaurantsOutputSchema = outputObject({
  restaurants: z.array(searchRestaurantOutputSchema),
  next_cursor: z.string().nullable(),
  filter_summary: filterSummaryOutputSchema,
  reason: z.string(),
  suggestions: z.array(z.string()),
});

export const getMenuOutputSchema = outputObject({
  restaurant: restaurantOutputSchema,
  items: z.array(dishOutputSchema),
  next_cursor: z.string().nullable(),
  filter_summary: filterSummaryOutputSchema,
  reason: z.string(),
  suggestions: z.array(z.string()),
});

export const cartOutputSchema = outputObject(cartOutputFields);
export const previewOutputSchema = outputObject(previewOutputFields);

export const placeOrderOutputSchema = outputObject({
  ...previewOutputFields,
  stage: z.enum(['RECONFIRM_REQUIRED', 'PLACED']),
  order_id: z.string().nullable(),
  restaurant_id: z.string(),
  status: z.string(),
  cart_version: z.number().int(),
  cart_cleared: z.boolean(),
});

const orderRestaurantOutputSchema = z
  .object({
    id: z.string(),
    name: z.string().nullable(),
    city: z.string().nullable(),
    cuisine: z.string().nullable(),
    rating: z.number().nullable(),
    is_open: z.boolean().nullable(),
  })
  .strict();

const orderItemOutputSchema = z
  .object({
    id: z.string(),
    restaurant_id: z.string(),
    name: z.string(),
    veg_type: z.string(),
    jain_friendly: z.boolean(),
    spice_level: z.number().int(),
    allergens: z.array(z.string()),
    price: z.number(),
    quantity: z.number().int(),
    line_total: z.number(),
    eta_minutes: z.number(),
  })
  .strict();

const orderTimelineOutputSchema = z
  .object({
    status: z.string(),
    offset_seconds: z.number(),
    at: z.string(),
    completed: z.boolean(),
  })
  .strict();

export const orderOutputSchema = outputObject({
  order_id: z.string(),
  status: z.string(),
  restaurant: orderRestaurantOutputSchema,
  total: z.number(),
  currency: z.string(),
  items: z.array(orderItemOutputSchema),
  item_count: z.number().int(),
  eta_minutes: z.number().nullable(),
  address: z.record(z.unknown()).nullable(),
  constraints: z.record(z.unknown()).nullable(),
  placed_at: z.string(),
  cancelled_at: z.string().nullable(),
  cancelable: z.boolean(),
  timeline: z.array(orderTimelineOutputSchema),
});

export const mcpSchemas = Object.freeze({
  search_restaurants: Object.freeze({
    inputSchema: searchRestaurantsInputSchema,
    outputSchema: searchRestaurantsOutputSchema,
  }),
  get_menu: Object.freeze({
    inputSchema: getMenuInputSchema,
    outputSchema: getMenuOutputSchema,
  }),
  add_to_cart: Object.freeze({
    inputSchema: addToCartInputSchema,
    outputSchema: cartOutputSchema,
  }),
  view_cart: Object.freeze({
    inputSchema: emptyInputSchema,
    outputSchema: cartOutputSchema,
  }),
  preview_order: Object.freeze({
    inputSchema: emptyInputSchema,
    outputSchema: previewOutputSchema,
  }),
  place_order: Object.freeze({
    inputSchema: placeOrderInputSchema,
    outputSchema: placeOrderOutputSchema,
  }),
  track_order: Object.freeze({
    inputSchema: trackOrderInputSchema,
    outputSchema: orderOutputSchema,
  }),
  cancel_order: Object.freeze({
    inputSchema: cancelOrderInputSchema,
    outputSchema: orderOutputSchema,
  }),
});
