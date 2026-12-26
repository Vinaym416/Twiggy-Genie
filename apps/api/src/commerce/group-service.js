import { randomBytes, createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { HttpError } from '../auth/errors.js';
import { MAX_CART_QUANTITY, MAX_LINE_QUANTITY, strictestDiet } from '../policy/cart.js';
import { evaluateEligibility } from '../policy/eligibility.js';
import { createCatalogueRepository } from './repository.js';
import { createCartService, ensureAndLockCart, loadCart, parseStoredActive } from './cart-service.js';
import { toRestaurantDto } from './dto.js';

const tokenHash = token => createHash('sha256').update(token).digest('hex');
const TWO_HOURS = 2 * 60 * 60 * 1000;
const fail = (status, code, message) => { throw new HttpError(status, code, message); };
const dishDto = dish => ({
  id: dish.id, name: dish.name, price: dish.price,
  allergens: dish.allergens, veg_type: dish.vegType, spice_level: dish.spiceLevel
});
const groupInclude = {
  items: { orderBy: { id: 'asc' } }, restaurant: {
    select: { id: true, name: true, city: true, cuisine: true, rating: true, isOpen: true }
  }
};

export function createGroupService({ db, now = () => new Date() }) {
  const carts = createCartService({ db, now });

  async function lockGroup(tx, token) {
    const hash = tokenHash(token);
    await tx.$queryRaw(Prisma.sql`SELECT id FROM group_orders WHERE token_hash = ${hash} FOR UPDATE`);
    const group = await tx.groupOrder.findUnique({ where: { tokenHash: hash }, include: groupInclude });
    if (!group) fail(404, 'GROUP_NOT_FOUND', 'This group link is not valid.');
    if (group.closedAt || group.expiresAt <= now()) fail(410, 'GROUP_CLOSED', 'This group order is closed or expired.');
    return group;
  }

  async function context(tx, group, actorId, lines = group.items, includeActor = true) {
    const ids = [...new Set([group.ownerId, ...lines.map(i => i.userId), ...(includeActor ? [actorId] : [])])];
    const profiles = await tx.profile.findMany({ where: { userId: { in: ids } } });
    const owner = profiles.find(p => p.userId === group.ownerId);
    const actor = profiles.find(p => p.userId === actorId);
    if (!owner || (includeActor && !actor)) fail(404, 'NOT_FOUND', 'Profile not found.');
    if (includeActor && actor.city !== group.restaurant.city) fail(409, 'CITY_MISMATCH', 'Set your city to the group restaurant city to participate.');
    const rows = await createCatalogueRepository({ db: tx }).findCandidateDishes({ city: group.restaurant.city, restaurantId: group.restaurantId });
    const catalogue = new Map(rows.map(row => [row.dish.id, row]));
    const filters = { diet: strictestDiet(profiles.map(p => p.diet)), allergens: [...new Set(profiles.flatMap(p => p.allergens))], max_total: group.maxTotal };
    const compatibleCity = profiles.length === ids.length && profiles.every(p => p.city === group.restaurant.city);
    const eligible = (dishId, quantity = 1) => {
      const row = catalogue.get(dishId);
      if (!compatibleCity || !row) return false;
      return evaluateEligibility(row.dish, row.restaurant, owner, { ...filters, quantity }).eligible;
    };
    return { owner, filters, catalogue, eligible };
  }

  function validateLines(group, lines, ctx) {
    const totalQuantity = lines.reduce((sum, i) => sum + i.quantity, 0);
    if (totalQuantity > MAX_CART_QUANTITY) fail(409, 'CART_CONFLICT', 'The group can have at most 50 portions.');
    const byDish = new Map();
    for (const line of lines) {
      byDish.set(line.dishId, (byDish.get(line.dishId) || 0) + line.quantity);
      if (!ctx.eligible(line.dishId, line.quantity)) fail(409, 'GROUP_CONSTRAINT_CONFLICT', 'A dish conflicts with the group diet, allergens, city, budget or restaurant availability. Remove incompatible choices.');
    }
    if ([...byDish.values()].some(q => q > MAX_LINE_QUANTITY)) fail(409, 'CART_CONFLICT', 'Too many portions of one dish.');
    const total = lines.reduce((sum, i) => sum + ctx.catalogue.get(i.dishId).dish.price * i.quantity, 0);
    if (total > group.maxTotal) fail(409, 'BUDGET_EXCEEDED', 'The group total would exceed its budget.');
    return { total, byDish };
  }

  async function view(tx, group, actorId) {
    const ctx = await context(tx, group, actorId);
    const rows = group.items.map(line => {
      const row = ctx.catalogue.get(line.dishId);
      if (!row) return { id: line.id, dish_id: line.dishId, name: 'Unavailable dish', quantity: line.quantity, mine: line.userId === actorId, blocked: true, line_total: null };
      return {
        id: line.id, dish_id: row.dish.id, name: row.dish.name, quantity: line.quantity,
        mine: line.userId === actorId, blocked: !ctx.eligible(line.dishId, line.quantity),
        line_total: row.dish.price * line.quantity
      };
    });
    const total = rows.reduce((sum, i) => sum + (i.line_total ?? 0), 0);
    return {
      ok: true, owner: group.ownerId === actorId, restaurant: toRestaurantDto(group.restaurant),
      expires_at: group.expiresAt.toISOString(), version: group.version, max_total: group.maxTotal,
      total, items: rows, can_import: group.ownerId === actorId && rows.length > 0 && total <= group.maxTotal && rows.every(i => !i.blocked),
      menu: [...ctx.catalogue.values()].filter(row => ctx.eligible(row.dish.id)).map(row => dishDto(row.dish))
    };
  }

  async function create(userId, data) {
    return db.$transaction(async tx => {
      const profile = await tx.profile.findUnique({ where: { userId } });
      if (!profile) fail(404, 'NOT_FOUND', 'Profile not found.');
      const restaurant = await tx.restaurant.findUnique({ where: { id: data.restaurant_id }, select: groupInclude.restaurant.select });
      if (!restaurant || restaurant.city !== profile.city || !restaurant.isOpen) fail(409, 'RESTAURANT_UNAVAILABLE', 'Choose an open restaurant in your city.');
      await ensureAndLockCart(tx, userId);
      const active = await tx.groupOrder.count({ where: { ownerId: userId, closedAt: null, expiresAt: { gt: now() } } });
      if (active >= 3) fail(409, 'GROUP_LIMIT', 'Close an existing group before starting another.');
      const token = randomBytes(32).toString('base64url');
      const group = await tx.groupOrder.create({
        data: {
          ownerId: userId, restaurantId: restaurant.id, tokenHash: tokenHash(token),
          maxTotal: data.max_total, expiresAt: new Date(now().getTime() + TWO_HOURS)
        }, include: groupInclude
      });
      const response = await view(tx, group, userId);
      if (!response.menu.length) fail(409, 'NO_MATCHES', 'No eligible dishes at this restaurant within the group budget.');
      return { ...response, token };
    });
  }

  async function edit(userId, data) {
    return db.$transaction(async tx => {
      const group = await lockGroup(tx, data.token);
      if (data.version !== group.version) fail(409, 'GROUP_CHANGED', 'The group changed. Refresh and try again.');
      const mine = group.items.find(i => i.userId === userId && i.dishId === data.dish_id);
      const target = data.remove_id ? group.items.find(i => i.id === data.remove_id) : mine;
      if (data.remove_id && (!target || (target.userId !== userId && group.ownerId !== userId))) fail(403, 'GROUP_FORBIDDEN', 'You can only remove your own choices.');
      if (data.remove_id || data.quantity === 0) {
        if (!target) fail(404, 'NOT_FOUND', 'Choice not found.');
        // Removing a blocked item remains possible after a profile edit.
        await tx.groupItem.delete({ where: { id: target.id } });
      } else {
        const lines = [...group.items.filter(i => i.id !== mine?.id), { userId, dishId: data.dish_id, quantity: data.quantity }];
        const ctx = await context(tx, group, userId, lines);
        validateLines(group, lines, ctx);
        if (mine) await tx.groupItem.update({ where: { id: mine.id }, data: { quantity: data.quantity } });
        else await tx.groupItem.create({ data: { groupId: group.id, userId, dishId: data.dish_id, quantity: data.quantity } });
      }
      const updated = await tx.groupOrder.update({ where: { id: group.id }, data: { version: { increment: 1 } }, include: groupInclude });
      return view(tx, updated, userId);
    });
  }

  async function importCart(userId, data) {
    return db.$transaction(async tx => {
      const group = await lockGroup(tx, data.token);
      if (group.ownerId !== userId) fail(403, 'GROUP_FORBIDDEN', 'Only the group host can review and order.');
      if (data.version !== group.version) fail(409, 'GROUP_CHANGED', 'The group changed. Refresh and try again.');
      if (!group.items.length) fail(409, 'CART_EMPTY', 'Add choices before importing.');
      await ensureAndLockCart(tx, userId);
      const ctx = await context(tx, group, userId);
      const { byDish } = validateLines(group, group.items, ctx);
      const cart = await loadCart(tx, userId);
      const active = parseStoredActive(cart.activeConstraints).constraints;
      const cap = Math.min(active.max_total ?? group.maxTotal, group.maxTotal);
      // Reuse the exact normal-cart policy, inside the same transaction. No
      // order is placed here; one invalid line rolls back the entire group.
      for (const [dish_id, quantity] of byDish) {
        await carts.mutateCart(userId, {
          operation: 'add', dish_id, quantity, max_total: cap,
          constraints: { diet: ctx.filters.diet, allergens: ctx.filters.allergens }
        }, tx);
      }
      await tx.groupOrder.update({ where: { id: group.id }, data: { closedAt: now(), version: { increment: 1 } } });
      return { ok: true };
    });
  }

  async function close(userId, token) {
    return db.$transaction(async tx => {
      const group = await lockGroup(tx, token);
      if (group.ownerId !== userId) fail(403, 'GROUP_FORBIDDEN', 'Only the group host can close this group.');
      await tx.groupOrder.update({ where: { id: group.id }, data: { closedAt: now(), version: { increment: 1 } } });
      return { ok: true };
    });
  }
  return { create, edit, importCart, close, read: (userId, token) => db.$transaction(async tx => view(tx, await lockGroup(tx, token), userId)) };
}