import { Prisma } from '@prisma/client';
import { HttpError } from '../auth/errors.js';
import {
  buildOrderTimeline,
  deriveOrderStatus,
  isOrderCancelable,
} from '../policy/order.js';
import { validateOrderId } from './order-validation.js';

const TRANSACTION_OPTIONS = { maxWait: 10000, timeout: 15000 };

// Order history is built from persisted order rows and the immutable
// confirmation snapshot. The current restaurant row is an allowlisted fallback
// only; raw descriptions are never selected.
const ORDER_INCLUDE = {
  items: { orderBy: { dishId: 'asc' } },
  finalConfirmation: { select: { snapshot: true } },
  restaurant: {
    select: {
      id: true,
      name: true,
      city: true,
      cuisine: true,
      rating: true,
      isOpen: true,
    },
  },
};

function getSnapshot(order) {
  const snapshot = order.finalConfirmation?.snapshot;
  return snapshot && typeof snapshot === 'object' && !Array.isArray(snapshot)
    ? snapshot
    : null;
}

function getRestaurantDto(order, snapshot) {
  const stored = snapshot?.restaurant;
  if (stored && typeof stored === 'object' && !Array.isArray(stored)) {
    return {
      id: typeof stored.id === 'string' ? stored.id : order.restaurantId,
      name: typeof stored.name === 'string' ? stored.name : null,
      city: stored.city ?? null,
      cuisine: stored.cuisine ?? null,
      rating: stored.rating ?? null,
      is_open: stored.is_open ?? null,
    };
  }

  const current = order.restaurant;
  if (!current) {
    return {
      id: order.restaurantId,
      name: null,
      city: null,
      cuisine: null,
      rating: null,
      is_open: null,
    };
  }

  return {
    id: current.id,
    name: current.name,
    city: current.city,
    cuisine: current.cuisine,
    rating: current.rating,
    is_open: current.isOpen,
  };
}

function getCurrency(snapshot) {
  return typeof snapshot?.currency === 'string' ? snapshot.currency : 'INR';
}

function getEtaMinutes(order, snapshot) {
  if (Number.isInteger(snapshot?.eta_minutes)) {
    return snapshot.eta_minutes;
  }
  if (order.items.length === 0) return null;
  return Math.max(...order.items.map((item) => item.etaMinutes));
}

function getItemCount(order) {
  return order.items.reduce((sum, item) => sum + item.quantity, 0);
}

function toOrderItemDto(item, order) {
  return {
    id: item.dishId,
    restaurant_id: order.restaurantId,
    name: item.dishName,
    veg_type: item.vegType,
    jain_friendly: item.jainFriendly,
    spice_level: item.spiceLevel,
    allergens: Array.isArray(item.allergens) ? [...item.allergens] : [],
    price: item.price,
    quantity: item.quantity,
    line_total: item.price * item.quantity,
    eta_minutes: item.etaMinutes,
  };
}

function toOrderDetailDto(order, now) {
  const snapshot = getSnapshot(order);
  const status = deriveOrderStatus(order.createdAt, order.cancelledAt, now);

  return {
    ok: true,
    order_id: order.id,
    status,
    restaurant: getRestaurantDto(order, snapshot),
    total: order.total,
    currency: getCurrency(snapshot),
    items: order.items.map((item) => toOrderItemDto(item, order)),
    item_count: getItemCount(order),
    eta_minutes: getEtaMinutes(order, snapshot),
    address:
      order.addressSnapshot &&
      typeof order.addressSnapshot === 'object' &&
      !Array.isArray(order.addressSnapshot)
        ? order.addressSnapshot
        : null,
    constraints:
      order.constraintsSnapshot &&
      typeof order.constraintsSnapshot === 'object' &&
      !Array.isArray(order.constraintsSnapshot)
        ? order.constraintsSnapshot
        : null,
    placed_at: order.createdAt.toISOString(),
    cancelled_at: order.cancelledAt ? order.cancelledAt.toISOString() : null,
    cancelable: isOrderCancelable(status),
    timeline: buildOrderTimeline(order.createdAt, order.cancelledAt, now),
  };
}

function toOrderSummaryDto(order, now) {
  const snapshot = getSnapshot(order);
  const status = deriveOrderStatus(order.createdAt, order.cancelledAt, now);
  const restaurant = getRestaurantDto(order, snapshot);

  return {
    order_id: order.id,
    status,
    restaurant_id: order.restaurantId,
    restaurant_name: restaurant.name,
    total: order.total,
    currency: getCurrency(snapshot),
    item_count: getItemCount(order),
    eta_minutes: getEtaMinutes(order, snapshot),
    placed_at: order.createdAt.toISOString(),
    cancelled_at: order.cancelledAt ? order.cancelledAt.toISOString() : null,
    cancelable: isOrderCancelable(status),
    timeline: buildOrderTimeline(order.createdAt, order.cancelledAt, now),
  };
}

export function createOrderService({ db, now = () => new Date() }) {
  async function listOrders(userId) {
    const orders = await db.order.findMany({
      where: { userId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      include: ORDER_INCLUDE,
    });
    const at = now();
    return {
      ok: true,
      orders: orders.map((order) => toOrderSummaryDto(order, at)),
    };
  }

  async function getOrder(userId, rawOrderId) {
    const orderId = validateOrderId(rawOrderId);
    const order = await db.order.findFirst({
      where: { id: orderId, userId },
      include: ORDER_INCLUDE,
    });
    if (!order) {
      throw new HttpError(404, 'NOT_FOUND', 'Order not found');
    }
    const at = now();
    return toOrderDetailDto(order, at);
  }

  async function cancelOrder(userId, rawOrderId) {
    const orderId = validateOrderId(rawOrderId);

    return db.$transaction(async (tx) => {
      const lockedRows = await tx.$queryRaw(
        Prisma.sql`
          SELECT id
          FROM orders
          WHERE id = ${orderId}::uuid
            AND user_id = ${userId}::uuid
          FOR UPDATE
        `
      );
      if (!Array.isArray(lockedRows) || lockedRows.length === 0) {
        throw new HttpError(404, 'NOT_FOUND', 'Order not found');
      }

      const order = await tx.order.findUnique({
        where: { id: lockedRows[0].id },
        include: ORDER_INCLUDE,
      });
      if (!order) {
        throw new HttpError(404, 'NOT_FOUND', 'Order not found');
      }

      const at = now();
      const status = deriveOrderStatus(order.createdAt, order.cancelledAt, at);
      if (status === 'CANCELLED') {
        throw new HttpError(409, 'ORDER_TOO_LATE', 'Order is already cancelled');
      }
      if (!isOrderCancelable(status)) {
        throw new HttpError(
          409,
          'ORDER_TOO_LATE',
          status === 'DELIVERED'
            ? 'Order has already been delivered and cannot be cancelled'
            : 'Order can no longer be cancelled after preparation has begun'
        );
      }

      const updated = await tx.order.update({
        where: { id: order.id },
        data: { cancelledAt: at },
        include: ORDER_INCLUDE,
      });
      return toOrderDetailDto(updated, at);
    }, TRANSACTION_OPTIONS);
  }

  return { listOrders, getOrder, cancelOrder };
}
