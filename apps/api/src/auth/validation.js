import { z } from 'zod';
import { HttpError } from './errors.js';
import {
  ALLERGEN_VALUES,
  CITY_CENTERS,
  CITY_VALUES,
  DIET_VALUES,
  normalizeAllergen,
  normalizeCity,
  normalizeDiet,
} from '../policy/normalization.js';

export {
  ALLERGEN_VALUES,
  CITY_CENTERS,
  CITY_VALUES,
  DIET_VALUES,
  normalizeAllergen,
  normalizeCity,
  normalizeDiet,
};

const dietSchema = z.preprocess(normalizeDiet, z.enum(DIET_VALUES));
const citySchema = z.preprocess(normalizeCity, z.enum(CITY_VALUES));
const allergenSchema = z.preprocess(
  normalizeAllergen,
  z.enum(ALLERGEN_VALUES)
);
const allergensSchema = z
  .array(allergenSchema)
  .max(50)
  .transform((items) => [...new Set(items)])
  .default([]);
const budgetSchema = z.number().int().positive().max(1_000_000);
const addressSchema = z
  .string()
  .trim()
  .min(1, 'Address is required')
  .max(500);
const latSchema = z.number().finite().min(-90).max(90);
const lngSchema = z.number().finite().min(-180).max(180);
const emailSchema = z
  .string()
  .trim()
  .max(254)
  .email('Enter a valid email address, such as name@example.com')
  .transform((value) => value.toLowerCase());

export const signupSchema = z
  .object({
    email: emailSchema,
    password: z
      .string()
      .min(8, 'Password must be at least 8 characters')
      .max(200),
    profile: z
      .object({
        diet: dietSchema,
        allergens: allergensSchema,
        city: citySchema,
        budget: budgetSchema,
        address: addressSchema,
        lat: latSchema,
        lng: lngSchema,
      })
      .strict(),
  })
  .strict();

export const loginSchema = z
  .object({
    email: emailSchema,
    password: z.string().min(1).max(200),
  })
  .strict();

export const evalTokenSchema = z
  .object({
    diet: dietSchema,
    allergens: allergensSchema,
    city: citySchema,
    budget: budgetSchema.default(500),
  })
  .strict();

export const updateProfileSchema = z
  .object({
    diet: dietSchema.optional(),
    allergens: allergensSchema.optional(),
    city: citySchema.optional(),
    budget: budgetSchema.optional(),
    address: addressSchema.optional(),
    lat: latSchema.optional(),
    lng: lngSchema.optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, {
    message: 'At least one profile field is required',
  });

export function validateBody(schema, body) {
  const result = schema.safeParse(body);
  if (!result.success) {
    const issue = result.error.issues[0];
    const field = issue.path.join('.') || 'body';
    throw new HttpError(400, 'VALIDATION_FAILED', `${field}: ${issue.message}`);
  }
  return result.data;
}
