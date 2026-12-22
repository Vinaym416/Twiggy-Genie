import { z } from 'zod';
import { validateBody } from '../auth/validation.js';

export const previewOrderSchema = z.object({}).strict();

export const placeOrderSchema = z
  .object({
    confirmation_id: z.string().trim().min(1).max(512),
    accept_budget_overage: z.boolean().optional(),
  })
  .strict();

export function validatePreviewOrder(body) {
  return validateBody(previewOrderSchema, body === undefined ? {} : body);
}

export function validatePlaceOrder(body) {
  return validateBody(placeOrderSchema, body === undefined ? {} : body);
}
