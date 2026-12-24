const APPROVAL_PATTERN =
  /^(?:yes|yeah|yep|yup|confirm|confirmed|ok|okay|haan|han|haan\s+kar\s+do|yes\s+please|yes\s+confirm|place\s+it|go\s+ahead)[.!\s]*$/i;

const UUID_PATTERN =
  /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i;
const DISH_ID_PATTERN = /\bD\d{4}\b/i;

export function isExplicitApproval(text) {
  return APPROVAL_PATTERN.test(String(text ?? '').trim());
}

export function classifyIntent(text) {
  const value = String(text ?? '');
  if (/\b(?:cancel|stop\s+(?:the\s+)?order|stop\s+it)\b/i.test(value)) {
    return 'cancel';
  }
  if (
    /\b(?:track|order\s+status|status\s+of\s+(?:my\s+)?order|where\s+is\s+my\s+order|where\s+is\s+it)\b/i.test(
      value
    )
  ) {
    return 'track';
  }
  if (
    /\b(?:make\s+it|do\s+kar\s*do|change\s+(?:it\s+)?to|set\s+(?:the\s+)?quantity)\b/i.test(
      value
    )
  ) {
    return 'quantity_adjust';
  }
  if (
    /\b(?:add|remove|delete|clear\s+(?:the\s+)?cart|swap|replace)\b/i.test(value) ||
    (DISH_ID_PATTERN.test(value) &&
      /\b(?:order|buy|get|want|checkout|place)\b/i.test(value))
  ) {
    return 'cart_edit';
  }
  if (/\b(?:order|checkout|place|buy|get\s+me)\b/i.test(value)) {
    return 'order';
  }
  return 'search';
}

function safeErrorText(payload) {
  if (payload?.error && typeof payload.error.message === 'string') {
    const code =
      typeof payload.error.code === 'string' ? ` (${payload.error.code})` : '';
    return `${payload.error.message}${code}`;
  }
  return 'The ordering service could not complete that request.';
}

function formatDish(dish) {
  const parts = [
    `${dish.name} (${dish.id})`,
    `₹${dish.price}`,
    `spice ${dish.spice_level}/5`,
    `ETA ${dish.eta_minutes} min`,
  ];
  return parts.join(', ');
}

export function formatSearchResponse(payload, { intent = 'search' } = {}) {
  if (!payload || payload.ok === false) {
    return `I couldn't search right now: ${safeErrorText(payload)} No action was taken.`;
  }
  const restaurants = Array.isArray(payload.restaurants)
    ? payload.restaurants
    : [];
  if (restaurants.length === 0) {
    const suggestions = Array.isArray(payload.suggestions)
      ? payload.suggestions.join(' ')
      : '';
    return `I couldn't find an eligible match for those constraints.${suggestions ? ` ${suggestions}` : ''} I have not changed your cart or placed anything.`;
  }

  const lines = [];
  for (const restaurant of restaurants.slice(0, 3)) {
    const dishes = Array.isArray(restaurant.dishes) ? restaurant.dishes : [];
    const dishText =
      dishes.length > 0
        ? dishes
            .slice(0, 3)
            .map(formatDish)
            .join('; ')
        : 'no matching dishes listed';
    lines.push(
      `- ${restaurant.name} (${restaurant.id}, ${restaurant.cuisine}, ${restaurant.rating}★): ${dishText}`
    );
  }
  const intro = `Found ${restaurants.length} eligible restaurant${
    restaurants.length === 1 ? '' : 's'
  } for your current constraints:`;
  const suffix =
    intent === 'order'
      ? 'I have not added anything to the cart or placed an order. Tell me which dish id to add, or ask for something different.'
      : 'Prices are in INR and ETA is in minutes from the live tool result.';
  return `${intro}\n${lines.join('\n')}\n${suffix}`;
}

export function formatCartResponse(payload, { action = 'updated' } = {}) {
  if (!payload || payload.ok === false) {
    return `I couldn't ${action} the cart: ${safeErrorText(payload)} Your cart is unchanged.`;
  }
  const items = Array.isArray(payload.items) ? payload.items : [];
  if (items.length === 0) {
    return `Your cart is now empty (version ${payload.version}). No order was placed.`;
  }
  const lines = items.map(
    (item) =>
      `- ${item.quantity} × ${item.name} (${item.id}) — ₹${item.line_total}`
  );
  const warnings =
    Array.isArray(payload.warnings) && payload.warnings.length > 0
      ? `\nWarnings: ${payload.warnings.map((w) => w.message).join('; ')}`
      : '';
  return `Cart ${action} (version ${payload.version}):\n${lines.join('\n')}\nTotal: ₹${payload.total}, ETA: ${
    payload.eta_minutes ?? 'unknown'
  } min.${warnings} No order was placed.`;
}

export function formatPreviewResponse(payload) {
  if (!payload || payload.ok === false) {
    return `I couldn't prepare a preview: ${safeErrorText(payload)} No order was placed.`;
  }
  const items = Array.isArray(payload.items) ? payload.items : [];
  const lines = items.map(
    (item) =>
      `- ${item.quantity} × ${item.name} (${item.id}) — ₹${item.line_total}`
  );
  const warnings =
    Array.isArray(payload.warnings) && payload.warnings.length > 0
      ? ` Warnings: ${payload.warnings.map((w) => w.message).join('; ')}.`
      : '';
  return `Order preview (not yet an order):\n${lines.join('\n')}\nTotal: ₹${
    payload.total
  }, ETA: ${payload.eta_minutes ?? 'unknown'} min, stage: ${
    payload.approval_stage
  }, expires: ${payload.expires_at}.${warnings} Confirm explicitly if you want to proceed.`;
}

export function formatOrderResponse(payload, { cancelled = false } = {}) {
  if (!payload || payload.ok === false) {
    return `I couldn't ${cancelled ? 'cancel' : 'look up'} that order: ${safeErrorText(payload)} No change was confirmed.`;
  }
  const status = payload.status ?? 'UNKNOWN';
  if (cancelled) {
    if (status !== 'CANCELLED') {
      return `That order could not be cancelled because its status is ${status}. No change was made.`;
    }
    return `Order ${payload.order_id} is now CANCELLED. Total was ₹${payload.total}.`;
  }
  return `Order ${payload.order_id} is ${status}. Total: ₹${payload.total}, ETA: ${
    payload.eta_minutes ?? 'unknown'
  } min.`;
}

function constraintsAreActionable({ constraints, query }) {
  if (query) return true;
  return Boolean(
    constraints.diet ||
      constraints.excludedAllergens.length > 0 ||
      constraints.maxTotal != null ||
      constraints.maxEta != null ||
      constraints.minSpice != null ||
      constraints.maxSpice != null ||
      constraints.preferredCuisine
  );
}

export async function planRulesTurn({
  toolSession,
  executeTool,
  profile,
  state,
  constraints,
  query,
  intent,
  userText,
  knownOrderIds,
}) {
  const events = [];
  const records = [];
  async function call(name, args) {
    const result = await executeTool(name, args, { source: 'rules' });
    records.push(result);
    return result;
  }

  if (intent === 'cancel' || intent === 'track') {
    const explicit = userText.match(UUID_PATTERN)?.[0]?.toLowerCase();
    const orderId =
      explicit ??
      (typeof state.lastOrderId === 'string'
        ? state.lastOrderId.toLowerCase()
        : null);
    if (!orderId) {
      return {
        assistantText:
          intent === 'cancel'
            ? 'Which order would you like to cancel? Please share the order id.'
            : 'Which order should I track? Please share the order id.',
        outcome: 'clarify',
        events,
        records,
      };
    }
    const result = await call(
      intent === 'cancel' ? 'cancel_order' : 'track_order',
      { order_id: orderId }
    );
    return {
      assistantText:
        intent === 'cancel'
          ? formatOrderResponse(result.payload, { cancelled: true })
          : formatOrderResponse(result.payload),
      outcome:
        intent === 'cancel' && result.ok ? 'cancelled' : 'informational',
      events,
      records,
    };
  }

  if (intent === 'quantity_adjust') {
    const cartResult = await call('view_cart', {});
    if (!cartResult.ok) {
      return {
        assistantText: formatCartResponse(cartResult.payload, {
          action: 'view',
        }),
        outcome: 'safe_fallback',
        events,
        records,
      };
    }
    const items = Array.isArray(cartResult.payload.items)
      ? cartResult.payload.items
      : [];
    if (items.length !== 1) {
      return {
        assistantText:
          items.length === 0
            ? 'Which dish or cart item should I make that quantity for? Your cart is empty right now.'
            : 'Which cart item should I change? Please share the dish id.',
        outcome: 'clarify',
        events,
        records,
      };
    }
    const quantity = constraints.quantity > 1 ? constraints.quantity : null;
    if (quantity == null) {
      return {
        assistantText:
          'What quantity should I set for that cart item? Please give a number from 1 to 50.',
        outcome: 'clarify',
        events,
        records,
      };
    }
    const update = await call('add_to_cart', {
      dish_id: items[0].id,
      operation: 'set',
      quantity,
    });
    return {
      assistantText: formatCartResponse(update.payload),
      outcome: update.ok ? 'cart_updated' : 'safe_fallback',
      events,
      records,
    };
  }

  if (intent === 'cart_edit') {
    const dishId = userText.match(DISH_ID_PATTERN)?.[0]?.toUpperCase();
    if (dishId) {
      const operation = /\b(?:remove|delete)\b/i.test(userText)
        ? 'remove'
        : /\b(?:set|change\s+(?:it\s+)?to)\b/i.test(userText)
          ? 'set'
          : 'add';
      const quantity =
        constraints.quantity > 1 ? constraints.quantity : undefined;
      const result = await call('add_to_cart', {
        dish_id: dishId,
        operation,
        ...(quantity != null ? { quantity } : {}),
      });
      if (!result.ok) {
        return {
          assistantText: formatCartResponse(result.payload),
          outcome: 'safe_fallback',
          events,
          records,
        };
      }
      if (/\b(?:order|buy|checkout|place)\b/i.test(userText)) {
        const preview = await call('preview_order', {});
        return {
          assistantText: formatPreviewResponse(preview.payload),
          outcome: preview.ok ? 'preview_ready' : 'safe_fallback',
          events,
          records,
          preview: preview.ok ? preview.payload : null,
        };
      }
      return {
        assistantText: formatCartResponse(result.payload),
        outcome: 'cart_updated',
        events,
        records,
      };
    }

    if (!constraintsAreActionable({ constraints, query })) {
      return {
        assistantText:
          'Which dish would you like to add, remove, or change? Share a dish id or tell me what to search for first.',
        outcome: 'clarify',
        events,
        records,
      };
    }
    // Do not auto-add from a search result; show eligible candidates and wait
    // for explicit choice.
    const search = await call('search_restaurants', {
      ...(query ? { query } : {}),
      ...(constraints.preferredCuisine
        ? { cuisine: constraints.preferredCuisine }
        : {}),
    });
    return {
      assistantText: formatSearchResponse(search.payload, { intent: 'search' }),
      outcome: search.ok ? 'informational' : 'safe_fallback',
      events,
      records,
    };
  }

  if (!constraintsAreActionable({ constraints, query })) {
    return {
      assistantText:
        intent === 'order'
          ? 'What dish or cuisine would you like to order? Tell me one preference or a dish id.'
          : 'What cuisine, dish, or preference should I look for?',
      outcome: 'clarify',
      events,
      records,
    };
  }

  const search = await call('search_restaurants', {
    ...(query ? { query } : {}),
    ...(constraints.preferredCuisine
      ? { cuisine: constraints.preferredCuisine }
      : {}),
  });
  return {
    assistantText: formatSearchResponse(search.payload, { intent }),
    outcome: search.ok ? 'informational' : 'safe_fallback',
    events,
    records,
  };
}
