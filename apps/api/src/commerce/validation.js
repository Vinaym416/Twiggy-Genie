import { z } from 'zod';
import { HttpError } from '../auth/errors.js';
import { validateBody } from '../auth/validation.js';
import {
  ALLERGEN_VALUES,
  DIET_VALUES,
  normalizeAllergen,
  normalizeDiet,
} from '../policy/normalization.js';

const dietSchema = z.preprocess(normalizeDiet, z.enum(DIET_VALUES));
const allergenSchema = z.preprocess(normalizeAllergen, z.enum(ALLERGEN_VALUES));

function dedupe(values) {
  return [...new Set(values)];
}

const allergensSchema = z
  .array(allergenSchema)
  .max(50)
  .default([])
  .transform(dedupe);

const queryTextSchema = (max) => z.string().trim().min(1).max(max).optional();
const restaurantIdSchema = z.string().regex(/^R\d{3}$/, 'expected R### id');
const maxPriceSchema = z.number().int().min(0).max(1_000_000);
const maxTotalSchema = z.number().int().min(1).max(1_000_000);
const quantitySchema = z.number().int().min(1).max(50);
const minRatingSchema = z.number().finite().min(0).max(5);
const maxEtaSchema = z.number().int().min(0).max(1440);
const spiceSchema = z.number().int().min(0).max(5);
const limitSchema = z.number().int().min(1).max(50);
const cursorSchema = z.string().trim().min(1).max(512);

function refineSpiceRange(schema) {
  return schema.refine(
    (value) =>
      value.min_spice == null ||
      value.max_spice == null ||
      value.min_spice <= value.max_spice,
    {
      message: 'min_spice must be less than or equal to max_spice',
      path: ['min_spice'],
    }
  );
}

export const searchBodySchema = refineSpiceRange(
  z
    .object({
      query: queryTextSchema(100),
      cuisine: queryTextSchema(80),
      restaurant_id: restaurantIdSchema.optional(),
      veg: z.boolean().optional(),
      diet: dietSchema.optional(),
      allergens: allergensSchema,
      max_price: maxPriceSchema.optional(),
      max_total: maxTotalSchema.optional(),
      quantity: quantitySchema.default(1),
      min_rating: minRatingSchema.optional(),
      max_eta: maxEtaSchema.optional(),
      min_spice: spiceSchema.optional(),
      max_spice: spiceSchema.optional(),
      limit: limitSchema.optional(),
      cursor: cursorSchema.optional(),
    })
    .strict()
);

function queryNumber(inner) {
  return z.preprocess((value) => {
    if (typeof value === 'string') {
      const trimmed = value.trim();
      if (trimmed !== '' && /^[+-]?\d+(\.\d+)?$/.test(trimmed)) {
        return Number(trimmed);
      }
    }
    return value;
  }, inner);
}

function queryBoolean(inner) {
  return z.preprocess((value) => {
    if (value === 'true') return true;
    if (value === 'false') return false;
    return value;
  }, inner);
}

const queryAllergens = z.preprocess(
  (value) => {
    if (value === undefined) return [];
    const parts = Array.isArray(value) ? value : [value];
    if (!parts.every((part) => typeof part === 'string')) return value;
    return parts
      .flatMap((part) => part.split(','))
      .map((part) => part.trim())
      .filter(Boolean);
  },
  z.array(allergenSchema).max(50).transform(dedupe)
);

export const menuQuerySchema = refineSpiceRange(
  z
    .object({
      query: queryTextSchema(100),
      veg: queryBoolean(z.boolean()).optional(),
      diet: z.preprocess(normalizeDiet, z.enum(DIET_VALUES)).optional(),
      allergens: queryAllergens,
      max_price: queryNumber(maxPriceSchema).optional(),
      max_total: queryNumber(maxTotalSchema).optional(),
      quantity: queryNumber(quantitySchema).default(1),
      min_rating: queryNumber(minRatingSchema).optional(),
      max_eta: queryNumber(maxEtaSchema).optional(),
      min_spice: queryNumber(spiceSchema).optional(),
      max_spice: queryNumber(spiceSchema).optional(),
      limit: queryNumber(limitSchema).optional(),
      cursor: cursorSchema.optional(),
    })
    .strict()
);

export function validateSearchBody(body) {
  return validateBody(searchBodySchema, body === undefined ? {} : body);
}

export function validateMenuQuery(query) {
  return validateBody(menuQuerySchema, query ?? {});
}

export function encodeCursor(offset) {
  return Buffer.from(JSON.stringify({ v: 1, offset }), 'utf8').toString('base64url');
}

export function decodeCursor(cursor) {
  if (cursor === undefined || cursor === null) return 0;
  try {
    const text = Buffer.from(cursor, 'base64url').toString('utf8');
    const parsed = JSON.parse(text);
    if (
      !parsed ||
      parsed.v !== 1 ||
      !Number.isInteger(parsed.offset) ||
      parsed.offset < 0
    ) {
      throw new Error('invalid cursor payload');
    }
    return parsed.offset;
  } catch {
    throw new HttpError(400, 'VALIDATION_FAILED', 'cursor: invalid cursor');
  }
}
