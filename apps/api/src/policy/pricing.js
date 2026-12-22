// Integer-rupee pricing with no hidden fees. Returns line totals and the cart
// total without mutating the supplied items.
export function priceAndCartTotal(items = []) {
  if (!Array.isArray(items)) {
    throw new TypeError('items must be an array');
  }

  let subtotal = 0;
  let itemCount = 0;
  const lines = [];

  for (const item of items) {
    const price = item?.price;
    const quantity = item?.quantity ?? 1;

    if (!Number.isInteger(price) || price < 0) {
      throw new RangeError('price must be a non-negative integer');
    }
    if (!Number.isInteger(quantity) || quantity < 1) {
      throw new RangeError('quantity must be a positive integer');
    }

    const lineTotal = price * quantity;
    subtotal += lineTotal;
    itemCount += quantity;
    lines.push({ ...item, quantity, line_total: lineTotal });
  }

  return {
    lines,
    subtotal,
    total: subtotal,
    item_count: itemCount,
    currency: 'INR',
  };
}
