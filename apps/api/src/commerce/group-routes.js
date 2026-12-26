import { Router } from 'express';
import { z } from 'zod';
import { validateBody } from '../auth/validation.js';
const token = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const dish = z.string().regex(/^D\d{4}$/);
const version = z.number().int().nonnegative();
const invite = z.object({ token }).strict();
const change = z.union([
  z.object({ token, version, dish_id: dish, quantity: z.number().int().min(0).max(50) }).strict(),
  z.object({ token, version, remove_id: z.string().uuid() }).strict(),
]);
const start = z.object({ restaurant_id: z.string().regex(/^R\d{3}$/), max_total: z.number().int().min(1).max(1_000_000) }).strict();
const transfer = z.object({ token, version }).strict();

export function createGroupRouter({ service, requireAuth }) {
  const router = Router();
  const route = (path, schema, action) => router.post('/api/commerce/groups' + path, requireAuth, async (req, res) => {
    const data = validateBody(schema, req.body);
    res.json(await action(req.auth.user.id, data));
  });
  route('', start, (id, data) => service.create(id, data));
  route('/view', invite, (id, data) => service.read(id, data.token));
  route('/item', change, (id, data) => service.edit(id, data));
  route('/import', transfer, (id, data) => service.importCart(id, data));
  route('/close', invite, (id, data) => service.close(id, data.token));
  return router;
}