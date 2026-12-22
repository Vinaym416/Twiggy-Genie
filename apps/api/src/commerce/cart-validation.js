import { z } from 'zod';
import { validateBody } from '../auth/validation.js';
import {
  ALLERGEN_VALUES,
  DIET_VALUES,
  normalizeAllergen,
  normalizeDiet,
} from '../policy/normalization.js';

const dietSchema = z.preprocess(normalizeDiet, z.enum(DIET_VALUES));
const allergenSchema = z.preprocess(normalizeAllergen, z.enum(ALLERGEN_VALUES));
const allergensSchema = z
  .array(allergenSchema)
  .max(50)
  .transform((values) => [...new Set(values)]);

const dishIdSchema = z.string().regex(/^D\d{4}$/, 'expected D#### id');
const quantitySchema = z.number().int().min(1).max(50);
const maxPriceSchema = z.number().int().min(0).max(1_000_000);
const maxTotalSchema = z.number().int().min(1).max(1_000_000);
const minRatingSchema = z.number().finite().min(0).max(5);
const maxEtaSchema = z.number().int().min(0).max(1440);
const spiceSchema = z.number().int().min(0).max(5);

const constraintsSchema = z
  .object({
    diet: dietSchema.optional(),
    veg: z.boolean().optional(),
    allergens: allergensSchema.optional(),
    max_price: maxPriceSchema.optional(),
    max_eta: maxEtaSchema.optional(),
    min_spice: spiceSchema.optional(),
    max_spice: spiceSchema.optional(),
    min_rating: minRatingSchema.optional(),
  })
  .strict()
  .refine(
    (value) =>
      value.min_spice == null ||
      value.max_spice == null ||
      value.min_spice <= value.max_spice,
    {
      message: 'min_spice must be less than or equal to max_spice',
      path: ['min_spice'],
    }
  );

export const cartMutationSchema = z
  .object({
    dish_id: dishIdSchema.optional(),
    quantity: quantitySchema.optional(),
    operation: z
      .enum(['add', 'set', 'remove', 'replace', 'clear'])
      .default('add'),
    replacement_dish_id: dishIdSchema.optional(),
    constraints: constraintsSchema.optional(),
    max_total: maxTotalSchema.optional(),
    expected_cart_version: z.number().int().min(0).max(1_000_000).optional(),
    request_id: z.string().trim().min(1).max(128).optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.operation === 'clear') return;

    if (value.dish_id === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'dish_id is required for this operation',
        path: ['dish_id'],
      });
    }

    if (value.operation === 'replace') {
      if (value.replacement_dish_id === undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'replacement_dish_id is required for replace',
          path: ['replacement_dish_id'],
        });
      } else if (value.replacement_dish_id === value.dish_id) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'replacement_dish_id must differ from dish_id',
          path: ['replacement_dish_id'],
        });
      }
    } else if (value.replacement_dish_id !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'replacement_dish_id is only valid for replace',
        path: ['replacement_dish_id'],
      });
    }
  });

export function validateCartMutation(body) {
  return validateBody(cartMutationSchema, body === undefined ? {} : body);
}
