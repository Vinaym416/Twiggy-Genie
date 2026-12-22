import { z } from 'zod';
import { HttpError } from '../auth/errors.js';
import { validateBody } from '../auth/validation.js';

const ORDER_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const orderIdSchema = z
  .string()
  .regex(ORDER_ID_PATTERN, 'expected UUID');

export const cancelOrderBodySchema = z.object({}).strict();

export function validateOrderId(value) {
  const result = orderIdSchema.safeParse(value);
  if (!result.success) {
    throw new HttpError(400, 'VALIDATION_FAILED', 'order_id: expected UUID');
  }
  return result.data;
}

export function validateCancelOrderBody(body) {
  return validateBody(
    cancelOrderBodySchema,
    body === undefined ? {} : body
  );
}
