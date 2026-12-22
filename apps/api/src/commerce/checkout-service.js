import { Prisma } from '@prisma/client';
import { HttpError } from '../auth/errors.js';
import { generateToken, hashToken } from '../auth/tokens.js';
import {
  CONFIRMATION_TTL_MS,
  approvalsRemaining,
  isConfirmationExpired,
  requiresSecondConfirmation,
} from '../policy/checkout.js';
import { emptyConstraints } from '../policy/cart.js';
import {
  activeColumnValue,
  ensureAndLockCart,
  loadCart,
  parseStoredActive,
  serializeActive,
} from './cart-service.js';
import { buildOrderSnapshot } from './order-snapshot.js';

const TRANSACTION_OPTIONS = { maxWait: 10000, timeout: 15000 };

function createConfirmation(tx, {
  cartId,
  userId,
  cartVersion,
  snapshot,
  stage,
  createdAt,
}) {
  const confirmationId = generateToken();
  const tokenHash = hashToken(confirmationId);
  const expiresAt = new Date(createdAt.getTime() + CONFIRMATION_TTL_MS);

  return tx.confirmation
    .create({
      data: {
        tokenHash,
        cartId,
        userId,
        cartVersion,
        snapshotHash: snapshot.snapshot_hash,
        snapshot,
        expiresAt,
        stage,
        createdAt,
      },
    })
    .then((row) => ({ confirmationId, row }));
}

function supersedeOtherConfirmations(tx, {
  userId,
  cartId,
  excludeId,
  changedAt,
}) {
  return tx.confirmation.updateMany({
    where: {
      userId,
      cartId,
      id: { not: excludeId },
      consumedAt: null,
      supersededAt: null,
    },
    data: { supersededAt: changedAt },
  });
}

function assertOrderable(current) {
  const { evaluation, activeConstraints } = current;

  if (evaluation.lines.length === 0) {
    throw new HttpError(409, 'EMPTY_CART', 'Cart is empty');
  }

  const blocked = evaluation.lines.find((line) => !line.eligible);
  if (blocked) {
    throw new HttpError(
      409,
      blocked.code || 'VALIDATION_FAILED',
      blocked.message || 'Cart item is not eligible for checkout'
    );
  }

  if (evaluation.explicit_cap_exceeded) {
    throw new HttpError(
      409,
      'BUDGET_EXCEEDED',
      `Cart total ${evaluation.total} exceeds explicit max_total ${activeConstraints.max_total}`
    );
  }

  if (
    evaluation.eta_minutes == null ||
    evaluation.lines.some((line) => line.eta_minutes == null)
  ) {
    throw new HttpError(409, 'ETA_EXCEEDED', 'Delivery ETA cannot be verified');
  }
}

function previewResponse(snapshot, confirmation, confirmationId) {
  const restaurant = snapshot.restaurant;
  return {
    ok: true,
    cart_id: snapshot.cart_id,
    version: snapshot.cart_version,
    restaurant: restaurant
      ? {
          id: restaurant.id,
          name: restaurant.name,
          city: restaurant.city,
          cuisine: restaurant.cuisine,
          rating: restaurant.rating,
          is_open: restaurant.is_open,
        }
      : null,
    items: snapshot.items.map((item) => ({
      id: item.dish_id,
      restaurant_id: item.restaurant_id,
      name: item.name,
      veg_type: item.veg_type,
      jain_friendly: item.jain_friendly,
      spice_level: item.spice_level,
      allergens: [...item.allergens],
      price: item.price,
      prep_minutes: item.prep_minutes,
      rating: item.rating,
      eta_minutes: item.eta_minutes,
      quantity: item.quantity,
      line_total: item.line_total,
      blocked: false,
      block_reason: null,
      block_message: null,
    })),
    subtotal: snapshot.subtotal,
    total: snapshot.total,
    currency: snapshot.currency,
    eta_minutes: snapshot.eta_minutes,
    constraints: snapshot.constraints,
    default_budget: snapshot.default_budget,
    over_budget: snapshot.over_budget,
    checkout_eligible: true,
    warnings: snapshot.warnings,
    confirmation_id: confirmationId,
    expires_at: confirmation.expiresAt.toISOString(),
    approval_stage: confirmation.stage,
    approvals_remaining: approvalsRemaining(
      confirmation.stage,
      snapshot.total
    ),
    snapshot_hash: snapshot.snapshot_hash,
  };
}

function isFinalConfirmationUniqueViolation(err) {
  if (err?.code !== 'P2002') return false;
  const target = Array.isArray(err?.meta?.target)
    ? err.meta.target.join(',')
    : String(err?.meta?.target ?? '');
  return (
    target.includes('final_confirmation_id') ||
    JSON.stringify(err?.meta ?? {}).includes('final_confirmation_id')
  );
}

export function createCheckoutService({ db, now = () => new Date() }) {
  async function previewOrder(userId) {
    return db.$transaction(async (tx) => {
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
      const current = buildOrderSnapshot(profile, cart, stored.constraints);
      assertOrderable(current);

      const createdAt = now();
      await tx.confirmation.updateMany({
        where: {
          userId,
          cartId: cart.id,
          consumedAt: null,
          supersededAt: null,
        },
        data: { supersededAt: createdAt },
      });

      const { confirmationId, row } = await createConfirmation(tx, {
        cartId: cart.id,
        userId,
        cartVersion: cart.version,
        snapshot: current.snapshot,
        stage: 'INITIAL',
        createdAt,
      });

      return previewResponse(current.snapshot, row, confirmationId);
    }, TRANSACTION_OPTIONS);
  }

  async function placeOrder(userId, data) {
    try {
      return await db.$transaction(async (tx) => {
        await ensureAndLockCart(tx, userId);
        const cart = await loadCart(tx, userId);
        if (!cart) {
          throw new HttpError(404, 'NOT_FOUND', 'Cart not found');
        }
        const profile = await tx.profile.findUnique({ where: { userId } });
        if (!profile) {
          throw new HttpError(404, 'NOT_FOUND', 'Profile not found');
        }

        const tokenHash = hashToken(data.confirmation_id);
        const lockedRows = await tx.$queryRaw(
          Prisma.sql`
            SELECT id
            FROM confirmations
            WHERE token_hash = ${tokenHash}
              AND user_id = ${userId}::uuid
            FOR UPDATE
          `
        );
        if (!Array.isArray(lockedRows) || lockedRows.length === 0) {
          throw new HttpError(404, 'NOT_FOUND', 'Confirmation not found');
        }

        const confirmation = await tx.confirmation.findUnique({
          where: { id: lockedRows[0].id },
        });
        if (
          !confirmation ||
          confirmation.userId !== userId ||
          confirmation.cartId !== cart.id
        ) {
          throw new HttpError(404, 'NOT_FOUND', 'Confirmation not found');
        }

        const changedAt = now();
        if (confirmation.consumedAt) {
          throw new HttpError(
            409,
            'INVALID_CONFIRMATION',
            'Confirmation has already been used'
          );
        }
        if (confirmation.supersededAt) {
          throw new HttpError(
            409,
            'INVALID_CONFIRMATION',
            'Confirmation has been superseded; request a fresh preview'
          );
        }
        if (isConfirmationExpired(confirmation.expiresAt, changedAt)) {
          throw new HttpError(
            409,
            'CONFIRMATION_EXPIRED',
            'Confirmation has expired; request a fresh preview'
          );
        }
        if (confirmation.cartVersion !== cart.version) {
          throw new HttpError(
            409,
            'CART_CHANGED',
            'Cart has changed since the preview; request a fresh preview'
          );
        }

        const stored = parseStoredActive(cart.activeConstraints);
        const current = buildOrderSnapshot(profile, cart, stored.constraints);
        assertOrderable(current);

        if (confirmation.snapshotHash !== current.snapshotHash) {
          throw new HttpError(
            409,
            'CART_CHANGED',
            'Cart, profile or catalogue changed since the preview; request a fresh preview'
          );
        }

        const { snapshot } = current;
        if (snapshot.over_budget && data.accept_budget_overage !== true) {
          throw new HttpError(
            409,
            'BUDGET_APPROVAL_REQUIRED',
            `Cart total ${snapshot.total} exceeds default budget ${snapshot.default_budget}; explicit budget overage approval is required`
          );
        }

        const needsSecond = requiresSecondConfirmation(snapshot.total);

        if (confirmation.stage === 'INITIAL' && needsSecond) {
          await tx.confirmation.update({
            where: { id: confirmation.id },
            data: { consumedAt: changedAt },
          });
          await supersedeOtherConfirmations(tx, {
            userId,
            cartId: cart.id,
            excludeId: confirmation.id,
            changedAt,
          });
          const second = await createConfirmation(tx, {
            cartId: cart.id,
            userId,
            cartVersion: cart.version,
            snapshot,
            stage: 'SECOND',
            createdAt: changedAt,
          });
          return {
            ...previewResponse(snapshot, second.row, second.confirmationId),
            stage: 'RECONFIRM_REQUIRED',
            order_id: null,
          };
        }

        if (confirmation.stage === 'SECOND' && !needsSecond) {
          throw new HttpError(
            409,
            'INVALID_CONFIRMATION',
            'Confirmation stage is not valid for this order'
          );
        }

        // All validation is complete; consume the final confirmation, create
        // the immutable order snapshot, and reset the cart atomically.
        await tx.confirmation.update({
          where: { id: confirmation.id },
          data: { consumedAt: changedAt },
        });
        await supersedeOtherConfirmations(tx, {
          userId,
          cartId: cart.id,
          excludeId: confirmation.id,
          changedAt,
        });

        const order = await tx.order.create({
          data: {
            userId,
            restaurantId: snapshot.restaurant.id,
            finalConfirmationId: confirmation.id,
            total: snapshot.total,
            addressSnapshot: snapshot.address,
            constraintsSnapshot: {
              ...snapshot.constraints,
              default_budget: snapshot.default_budget,
              over_budget: snapshot.over_budget,
              active_constraints: snapshot.active_constraints,
            },
            createdAt: changedAt,
            items: {
              create: snapshot.items.map((item) => ({
                dishId: item.dish_id,
                dishName: item.name,
                price: item.price,
                quantity: item.quantity,
                vegType: item.veg_type,
                jainFriendly: item.jain_friendly,
                spiceLevel: item.spice_level,
                allergens: item.allergens,
                etaMinutes: item.eta_minutes,
              })),
            },
          },
        });

        await tx.cartItem.deleteMany({ where: { cartId: cart.id } });
        const nextActive = serializeActive(
          emptyConstraints(),
          stored.requestIds
        );
        const updatedCart = await tx.cart.update({
          where: { id: cart.id },
          data: {
            version: { increment: 1 },
            activeConstraints: activeColumnValue(nextActive),
          },
        });

        return {
          ok: true,
          stage: 'PLACED',
          order_id: order.id,
          restaurant_id: snapshot.restaurant.id,
          status: 'PLACED',
          total: snapshot.total,
          currency: snapshot.currency,
          eta_minutes: snapshot.eta_minutes,
          cart_id: cart.id,
          cart_version: updatedCart.version,
          cart_cleared: true,
        };
      }, TRANSACTION_OPTIONS);
    } catch (err) {
      if (isFinalConfirmationUniqueViolation(err)) {
        throw new HttpError(
          409,
          'INVALID_CONFIRMATION',
          'Confirmation has already been used'
        );
      }
      throw err;
    }
  }

  return { previewOrder, placeOrder };
}
