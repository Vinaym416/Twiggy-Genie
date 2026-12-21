import { z } from 'zod';
import { HttpError } from './errors.js';

export const DIET_VALUES = ['veg', 'jain', 'eggetarian', 'nonveg'];
export const CITY_VALUES = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'];
export const ALLERGEN_VALUES = [
  'gluten',
  'tree_nut',
  'peanut',
  'soy',
  'dairy',
  'egg',
  'shellfish',
];

export const CITY_CENTERS = {
  Bengaluru: { lat: 12.9716, lng: 77.5946 },
  Mumbai: { lat: 19.076, lng: 72.8777 },
  Delhi: { lat: 28.6139, lng: 77.209 },
  Hyderabad: { lat: 17.385, lng: 78.4867 },
  Chennai: { lat: 13.0827, lng: 80.2707 },
  Pune: { lat: 18.5204, lng: 73.8567 },
};

const DIET_ALIASES = {
  veg: 'veg',
  vegetarian: 'veg',
  jain: 'jain',
  eggetarian: 'eggetarian',
  eggitarian: 'eggetarian',
  egg: 'eggetarian',
  nonveg: 'nonveg',
  nonvegetarian: 'nonveg',
};

const CITY_ALIASES = {
  bengaluru: 'Bengaluru',
  bangalore: 'Bengaluru',
  mumbai: 'Mumbai',
  bombay: 'Mumbai',
  delhi: 'Delhi',
  newdelhi: 'Delhi',
  hyderabad: 'Hyderabad',
  chennai: 'Chennai',
  madras: 'Chennai',
  pune: 'Pune',
};

const ALLERGEN_ALIASES = {
  gluten: 'gluten',
  treenut: 'tree_nut',
  treenuts: 'tree_nut',
  peanut: 'peanut',
  peanuts: 'peanut',
  soy: 'soy',
  soya: 'soy',
  dairy: 'dairy',
  milk: 'dairy',
  egg: 'egg',
  eggs: 'egg',
  shellfish: 'shellfish',
  shrimp: 'shellfish',
  prawn: 'shellfish',
  prawns: 'shellfish',
};

function compactKey(value) {
  return value.trim().toLowerCase().replace(/[\s_-]+/g, '');
}

export function normalizeDiet(value) {
  if (typeof value !== 'string') return value;
  const key = compactKey(value);
  return DIET_ALIASES[key] ?? key;
}

export function normalizeCity(value) {
  if (typeof value !== 'string') return value;
  const key = compactKey(value);
  return CITY_ALIASES[key] ?? value.trim();
}

export function normalizeAllergen(value) {
  if (typeof value !== 'string') return value;
  const key = compactKey(value);
  return ALLERGEN_ALIASES[key] ?? key;
}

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
const budgetSchema = z.number().int().positive();
const addressSchema = z
  .string()
  .trim()
  .min(1, 'Address is required')
  .max(500);
const latSchema = z.number().finite().min(-90).max(90);
const lngSchema = z.number().finite().min(-180).max(180);

export const signupSchema = z
  .object({
    email: z.string().trim().email().transform((value) => value.toLowerCase()),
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
    email: z.string().trim().email().transform((value) => value.toLowerCase()),
    password: z.string().min(1),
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
