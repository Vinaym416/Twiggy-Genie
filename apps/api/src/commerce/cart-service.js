import { Prisma } from '@prisma/client';
import { HttpError } from '../auth/errors.js';
import {
  MAX_CART_QUANTITY,
  MAX_LINE_QUANTITY,
  effectiveConstraints,
  emptyConstraints,
  evaluateCart,
  isConstraintEmpty,
  mergeConstraints,
  normalizeActiveConstraints,
} from '../policy/cart.js';
import { toDishDto, toRestaurantDto } from './dto.js';

const MAX_REQUEST_IDS = 50;

// Explicit allowlists only: raw descriptions are never selected.
const RESTAURANT_SELECT = {
  id: true,
  name: true,
  city: true,
  cuisine: true,
  lat: true,
  lng: true,
  rating: true,
  openHours: true,
  isOpen: true,
  priceBand: true,
};

const DISH_SELECT = {
  id: true,
  restaurantId: true,
  name: true,
  vegType: true,
  jainFriendly: true,
  spiceLevel: true,
  allergens: true,
  price: true,
  prepMinutes: true,
  rating: true,
  restaurant: { select: RESTAURANT_SELECT },
};

const CART_INCLUDE = {
  items: {
    orderBy: { dishId: 'asc' },
    include: {
      dish: { select: DISH_SELECT },
    },
  },
};

export function parseStoredActive(json) {
  const raw =
    json && typeof json === 'object' && !Array.isArray(json) ? json : {};
  const constraints = normalizeActiveConstraints(raw);
  const requestIds = Array.isArray(raw.request_ids)
    ? [
        ...new Set(
          raw.request_ids.filter(
            (value) => typeof value === 'string' && value.length > 0
          )
        ),
      ].slice(-MAX_REQUEST_IDS)
    : [];
  return { constraints, requestIds };
}

export function serializeActive(constraints, requestIds) {
  const normalized = normalizeActiveConstraints(constraints);
  if (isConstraintEmpty(normalized) && requestIds.length === 0) return null;
  return {
    ...normalized,
    request_ids: requestIds,
  };
}

export function activeColumnValue(serialized) {
  return serialized === null ? Prisma.DbNull : serialized;
}

function appendRequestId(existing, requestId) {
  if (!requestId) return existing;
  return [...existing.filter((value) => value !== requestId), requestId].slice(
    -MAX_REQUEST_IDS
  );
}

export function cartItemsToWorking(cart) {
  return cart.items.map((item) => {
    const { restaurant, ...dish } = item.dish;
    return {
      itemId: item.id,
      dish,
      restaurant,
      quantity: item.quantity,
    };
  });
}

function incomingConstraintsFrom(constraints) {
  if (!constraints) return {};
  return {
    diet: constraints.diet ?? null,
    allergens: constraints.allergens ?? [],
    max_price: constraints.max_price ?? null,
    max_eta: constraints.max_eta ?? null,
    min_spice: constraints.min_spice ?? null,
    max_spice: constraints.max_spice ?? null,
    min_rating: constraints.min_rating ?? null,
    veg: constraints.veg === true ? true : null,
  };
}

function assertLineQuantity(quantity) {
  if (
    !Number.isInteger(quantity) ||
    quantity < 1 ||
    quantity > MAX_LINE_QUANTITY
  ) {
    throw new HttpError(
      400,
      'VALIDATION_FAILED',
      `quantity: must be between 1 and ${MAX_LINE_QUANTITY}`
    );
  }
}

function assertSingleRestaurant(items) {
  const restaurantIds = new Set(items.map((item) => item.restaurant.id));
  if (restaurantIds.size > 1) {
    throw new HttpError(
      409,
      'CART_CONFLICT',
      'Cart can contain dishes from one restaurant only; clear the cart to switch restaurants'
    );
  }
}

function assertRestaurantCompatible(currentItems, newRestaurantId) {
  if (
    currentItems.length > 0 &&
    currentItems.some((item) => item.restaurant.id !== newRestaurantId)
  ) {
    throw new HttpError(
      409,
      'CART_CONFLICT',
      'Cart can contain dishes from one restaurant only; clear the cart to switch restaurants'
    );
  }
}

async function fetchDish(tx, dishId) {
  const row = await tx.dish.findUnique({
    where: { id: dishId },
    select: DISH_SELECT,
  });
  if (!row) {
    throw new HttpError(404, 'NOT_FOUND', 'Dish not found');
  }
  const { restaurant, ...dish } = row;
  return { dish, restaurant };
}

export function loadCart(dbOrTx, userId) {
  return dbOrTx.cart.findUnique({
    where: { userId },
    include: CART_INCLUDE,
  });
}

export async function ensureAndLockCart(tx, userId) {
  await tx.cart.createMany({
    data: [{ userId, version: 0 }],
    skipDuplicates: true,
  });
  await tx.$queryRaw(
    Prisma.sql`SELECT id FROM carts WHERE user_id = ${userId}::uuid FOR UPDATE`
  );
}

export function supersedePendingConfirmations(tx, userId, cartId, changedAt) {
  return tx.confirmation.updateMany({
    where: {
      userId,
      cartId,
      consumedAt: null,
      supersededAt: null,
    },
    data: { supersededAt: changedAt },
  });
}

export function buildCartResponse(profile, cart, constraints) {
  const workingItems = cartItemsToWorking(cart);
  const evaluation = evaluateCart({
    profile,
    items: workingItems,
    constraints,
  });

  return {
    ok: true,
    cart_id: cart.id,
    version: cart.version,
    restaurant: evaluation.restaurant
      ? toRestaurantDto(evaluation.restaurant)
      : null,
    items: evaluation.lines.map((line) => ({
      ...toDishDto({ dish: line.dish, etaMinutes: line.eta_minutes }),
      quantity: line.quantity,
      line_total: line.line_total,
      blocked: !line.eligible,
      block_reason: line.code ?? null,
      block_message: line.message ?? null,
    })),
    subtotal: evaluation.subtotal,
    total: evaluation.total,
    currency: evaluation.currency,
    eta_minutes: evaluation.eta_minutes,
    constraints: effectiveConstraints(profile, constraints),
    default_budget: evaluation.default_budget,
    over_budget: evaluation.over_budget,
    checkout_eligible: evaluation.checkout_eligible,
    warnings: evaluation.warnings,
  };
}

export function createCartService({ db, now = () => new Date() }) {
  async function getCart(userId) {
    const profile = await db.profile.findUnique({ where: { userId } });
    if (!profile) {
      throw new HttpError(404, 'NOT_FOUND', 'Profile not found');
    }

    let cart = await loadCart(db, userId);
    if (!cart) {
      await db.cart.createMany({
        data: [{ userId, version: 0 }],
        skipDuplicates: true,
      });
      cart = await loadCart(db, userId);
    }
    if (!cart) {
      throw new HttpError(404, 'NOT_FOUND', 'Cart not found');
    }

    const stored = parseStoredActive(cart.activeConstraints);
    return buildCartResponse(profile, cart, stored.constraints);
  }

  async function mutateCart(userId, data, existingTx = null) {
    const mutate = async (tx) => {
      await ensureAndLockCart(tx, userId);

      const cart = await loadCart(tx, userId);
      if (!cart) {
        throw new HttpError(404, 'NOT_FOUND', 'Cart not found');
      }
      const profile = await tx.profile.findUnique({ where: { userId } });
      if (!profile) {
        throw new HttpError(404, 'NOT_FOUND', 'Profile not found');
      }

      const stored = parseStoredActive(cart.activeConstraints);

      // Idempotent retry: same request_id returns the current authoritative
      // cart without applying the mutation again or bumping the version.
      if (data.request_id && stored.requestIds.includes(data.request_id)) {
        return buildCartResponse(profile, cart, stored.constraints);
      }

      if (
        data.expected_cart_version !== undefined &&
        cart.version !== data.expected_cart_version
      ) {
        throw new HttpError(
          409,
          'CART_CHANGED',
          `Cart version is ${cart.version}; expected ${data.expected_cart_version}`
        );
      }

      const changedAt = now();
      const operation = data.operation;

      if (operation === 'clear') {
        await tx.cartItem.deleteMany({ where: { cartId: cart.id } });
        const requestIds = appendRequestId(stored.requestIds, data.request_id);
        const nextActive = serializeActive(emptyConstraints(), requestIds);
        const updated = await tx.cart.update({
          where: { id: cart.id },
          data: {
            version: { increment: 1 },
            activeConstraints: activeColumnValue(nextActive),
          },
          include: CART_INCLUDE,
        });
        await supersedePendingConfirmations(tx, userId, cart.id, changedAt);
        return buildCartResponse(profile, updated, emptyConstraints());
      }

      const incoming = incomingConstraintsFrom(data.constraints);
      const nextConstraints = mergeConstraints(stored.constraints, incoming);

      if (data.max_total !== undefined) {
        const existingCap = stored.constraints.max_total;
        if (existingCap != null && data.max_total > existingCap) {
          throw new HttpError(
            409,
            'CART_CONFLICT',
            'Explicit max_total cannot be increased; clear the cart to start a new session'
          );
        }
        nextConstraints.max_total = data.max_total;
      } else {
        nextConstraints.max_total = stored.constraints.max_total;
      }

      if (
        nextConstraints.min_spice != null &&
        nextConstraints.max_spice != null &&
        nextConstraints.min_spice > nextConstraints.max_spice
      ) {
        throw new HttpError(
          400,
          'VALIDATION_FAILED',
          'constraints: min_spice must be less than or equal to max_spice'
        );
      }

      const currentItems = cartItemsToWorking(cart);
      const existingById = new Map(
        currentItems.map((item) => [item.dish.id, item])
      );
      const dishId = data.dish_id;
      let nextItems;
      let action;

      if (operation === 'add') {
        const existing = existingById.get(dishId);
        const amount = data.quantity ?? 1;
        if (existing) {
          const newQuantity = existing.quantity + amount;
          assertLineQuantity(newQuantity);
          nextItems = currentItems.map((item) =>
            item.itemId === existing.itemId
              ? { ...item, quantity: newQuantity }
              : item
          );
          action = {
            type: 'update',
            itemId: existing.itemId,
            quantity: newQuantity,
          };
        } else {
          const fetched = await fetchDish(tx, dishId);
          assertRestaurantCompatible(currentItems, fetched.restaurant.id);
          assertLineQuantity(amount);
          nextItems = [
            ...currentItems,
            {
              dish: fetched.dish,
              restaurant: fetched.restaurant,
              quantity: amount,
            },
          ];
          action = { type: 'create', dishId, quantity: amount };
        }
      } else if (operation === 'set') {
        const existing = existingById.get(dishId);
        const targetQuantity = data.quantity ?? 1;
        assertLineQuantity(targetQuantity);
        if (existing) {
          nextItems = currentItems.map((item) =>
            item.itemId === existing.itemId
              ? { ...item, quantity: targetQuantity }
              : item
          );
          action = {
            type: 'update',
            itemId: existing.itemId,
            quantity: targetQuantity,
          };
        } else {
          const fetched = await fetchDish(tx, dishId);
          assertRestaurantCompatible(currentItems, fetched.restaurant.id);
          nextItems = [
            ...currentItems,
            {
              dish: fetched.dish,
              restaurant: fetched.restaurant,
              quantity: targetQuantity,
            },
          ];
          action = { type: 'create', dishId, quantity: targetQuantity };
        }
      } else if (operation === 'remove') {
        const existing = existingById.get(dishId);
        if (!existing) {
          throw new HttpError(404, 'NOT_FOUND', 'Item is not in the cart');
        }
        nextItems = currentItems.filter(
          (item) => item.itemId !== existing.itemId
        );
        action = { type: 'delete', itemId: existing.itemId };
      } else if (operation === 'replace') {
        const existing = existingById.get(dishId);
        if (!existing) {
          throw new HttpError(404, 'NOT_FOUND', 'Item is not in the cart');
        }
        const replacementDishId = data.replacement_dish_id;
        if (existingById.has(replacementDishId)) {
          throw new HttpError(
            409,
            'CART_CONFLICT',
            'Replacement dish is already in the cart'
          );
        }
        const fetched = await fetchDish(tx, replacementDishId);
        const targetQuantity = data.quantity ?? existing.quantity;
        assertLineQuantity(targetQuantity);
        nextItems = currentItems.map((item) =>
          item.itemId === existing.itemId
            ? {
                itemId: item.itemId,
                dish: fetched.dish,
                restaurant: fetched.restaurant,
                quantity: targetQuantity,
              }
            : item
        );
        action = {
          type: 'replace',
          itemId: existing.itemId,
          replacementDishId,
          quantity: targetQuantity,
        };
      }

      const totalQuantity = nextItems.reduce(
        (sum, item) => sum + item.quantity,
        0
      );
      if (totalQuantity > MAX_CART_QUANTITY) {
        throw new HttpError(
          400,
          'VALIDATION_FAILED',
          `Cart cannot exceed ${MAX_CART_QUANTITY} total items`
        );
      }

      assertSingleRestaurant(nextItems);

      const evaluation = evaluateCart({
        profile,
        items: nextItems,
        constraints: nextConstraints,
      });

      // Removing lines after a profile edit must stay possible; only
      // revalidate the remaining cart when the edit itself adds restrictions
      // or changes the explicit cap.
      const shouldValidateLines =
        operation !== 'remove' ||
        data.constraints !== undefined ||
        data.max_total !== undefined;
      const shouldCheckNewCap =
        operation !== 'remove' || data.max_total !== undefined;

      if (
        shouldCheckNewCap &&
        nextConstraints.max_total != null &&
        evaluation.total > nextConstraints.max_total
      ) {
        throw new HttpError(
          409,
          'BUDGET_EXCEEDED',
          `Cart total ${evaluation.total} exceeds explicit max_total ${nextConstraints.max_total}`
        );
      }

      if (shouldValidateLines) {
        const blockedLine = evaluation.lines.find((line) => !line.eligible);
        if (blockedLine) {
          throw new HttpError(
            409,
            blockedLine.code,
            blockedLine.message ?? 'Dish is not eligible for this cart'
          );
        }
      }

      if (action.type === 'create') {
        await tx.cartItem.create({
          data: {
            cartId: cart.id,
            dishId: action.dishId,
            quantity: action.quantity,
          },
        });
      } else if (action.type === 'update') {
        await tx.cartItem.update({
          where: { id: action.itemId },
          data: { quantity: action.quantity },
        });
      } else if (action.type === 'delete') {
        await tx.cartItem.delete({ where: { id: action.itemId } });
      } else if (action.type === 'replace') {
        await tx.cartItem.update({
          where: { id: action.itemId },
          data: {
            dishId: action.replacementDishId,
            quantity: action.quantity,
          },
        });
      }

      const requestIds = appendRequestId(stored.requestIds, data.request_id);
      const nextActive = serializeActive(nextConstraints, requestIds);
      const updated = await tx.cart.update({
        where: { id: cart.id },
        data: {
          version: { increment: 1 },
          activeConstraints: activeColumnValue(nextActive),
        },
        include: CART_INCLUDE,
      });
      await supersedePendingConfirmations(tx, userId, cart.id, changedAt);

      return buildCartResponse(profile, updated, nextConstraints);
    };
    return existingTx ? mutate(existingTx) : db.$transaction(mutate);
  }

  return { getCart, mutateCart };
}
