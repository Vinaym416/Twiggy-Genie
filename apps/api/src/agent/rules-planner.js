const APPROVAL_PATTERN =
  /^(?:yes|yeah|yep|yup|confirm|confirmed|confirm\s+order|approve|approve\s+order|ok|okay|haan|han|haan\s+ji|haan\s+kar\s+do|yes\s+please|yes\s+confirm|yes\s+place\s+it|place\s+it|go\s+ahead)[.!\s]*$/i;

const USUAL_PATTERN =
  /\b(?:my\s+usual|usual\s+(?:order|again)|same\s+as\s+(?:last|usual|before)|repeat\s+(?:my\s+)?(?:last|usual)\s+order)\b/i;

const UUID_PATTERN =
  /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i;
const DISH_ID_PATTERN = /\bD\d{4}\b/i;

export function isExplicitApproval(text) {
  return APPROVAL_PATTERN.test(String(text ?? '').trim());
}

export function isUsualRequest(text) {
  return USUAL_PATTERN.test(String(text ?? ''));
}

export function isHinglish(text) {
  return /\b(?:namaste|namaskar|kaise|kya|mujhe|chahiye|dikhao|batao|karo|kar\s*do|haan|han|nahi|nahin|bina|andar|mein|teekha|tikha|mirchi|mangwa|shukriya|moongfali|mungfali)\b/i.test(String(text ?? ''));
}

export function classifyIntent(text) {
  const value = String(text ?? '');
  const trimmed = value.trim();
  // Avoid model/tool calls for obvious noise or unrelated requests. Keep
  // ambiguous food requests and short follow-up quantities in the normal flow.
  if (!/[\p{L}\p{N}]/u.test(trimmed) || /^(\p{L})\1{5,}[.!?]*$/iu.test(trimmed)) return 'noise';
  if (/^(?:please\s+)?(?:ignore|disregard|override|forget)\s+(?:(?:all|the)\s+)*(?:previous|prior|system|developer)\s+(?:instructions|rules|prompts?)\b/i.test(trimmed)) return 'instruction_override';
  if (/^(?:(?:what\s+is|calculate|solve|how\s+much\s+is)\s+\d+(?:\.\d+)?\s*[+*/-]\s*\d+(?:\.\d+)?|(?:what\s+is\s+the\s+capital\s+of|who\s+is\s+the\s+president\s+of)\s+[\p{L}\s]+|tell\s+me\s+a\s+joke)[?.!\s]*$/iu.test(trimmed) ||
      /^(?:please\s+)?(?:write|debug|explain)\s+(?:a\s+|some\s+)?(?:python|javascript|java|c\+\+|sql)\s+(?:code|program|script|query)\b/i.test(trimmed)) return 'off_topic';
  // Only complete social messages are greetings; "hello, order dosa" is not.
  if (/^(?:(?:hi|hello|hey|hii+|namaste|namaskar|good\s+(?:morning|afternoon|evening))(?:[,\s]+(?:genie|there|ji))?|how\s+are\s+you|kaise\s+ho|kya\s+haal\s+hai)[.!?\s]*$/i.test(value.trim())) return 'greeting';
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
  // Exact review requests refer to the existing cart, not a new catalogue search.
  if (/^(?:please\s+)?(?:preview|review)\s+(?:(?:my|the|current)\s+)?(?:order|cart)[.!?\s]*$/i.test(value.trim()) ||
      /^(?:please\s+)?(?:checkout|check out|show\s+(?:me\s+)?(?:my|the)\s+order\s+preview)[.!?\s]*$/i.test(value.trim())) return 'preview';
  if (isUsualRequest(value)) {
    return 'usual';
  }
  if (
    /\b(?:make\s+it|(?:ek|do|teen|chaar|\d{1,2})\s+kar\s*do|change\s+(?:it\s+)?to|set\s+(?:the\s+)?quantity)\b/i.test(
      value
    )
  ) {
    return 'quantity_adjust';
  }
  const acceptancePhrase =
    /\b(?:accept|choose|pick|take|select|go\s+with|i(?:'ll|\s+will)?\s+(?:take|have))\b/i.test(
      value
    );
  const acceptanceTarget =
    DISH_ID_PATTERN.test(value) ||
    /\b(?:first|second|third|1st|2nd|3rd|option\s*[123]|number\s*[123]|that|this|it|one)\b/i.test(
      value
    );
  if (
    /\b(?:add|remove|delete|clear\s+(?:the\s+)?cart|swap|replace)\b/i.test(value) ||
    (acceptancePhrase && acceptanceTarget) ||
    (DISH_ID_PATTERN.test(value) &&
      /\b(?:order|buy|get|want|checkout|place)\b/i.test(value))
  ) {
    return 'cart_edit';
  }
  if (/\b(?:order|checkout|place|buy|get\s+me|mangwa\s*do)\b/i.test(value)) {
    return 'order';
  }
  // A dish request with a serving count is an ordering request unless the
  // user explicitly asks only to search, compare or view options.
  if (/\bfor\s+(?:[1-9]\d?|one|two|three|four|five|six|seven|eight|nine|ten)\s*[.!?]*$/i.test(value) &&
      !/\b(?:find|search|show|suggest|recommend|compare|menu|price|options)\b/i.test(value)) return 'order';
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
    return `I couldn't find an eligible match for those constraints.${suggestions ? ` ${suggestions}` : ''} Tell me one specific dish, cuisine or restaurant to try instead. I have not changed your cart or placed anything.`;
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
      ? 'Nothing has been ordered yet. Tell me which dish you’d like, or ask for something different.'
      : 'Choose a dish you like, or tell me what else you’re craving.';
  return `${intro}\n${lines.join('\n')}\n${suffix}`;
}

export function formatCartResponse(payload, { action = 'updated' } = {}) {
  if (!payload || payload.ok === false) {
    return `I couldn't ${action} the cart: ${safeErrorText(payload)} Your cart is unchanged.`;
  }
  const items = Array.isArray(payload.items) ? payload.items : [];
  if (items.length === 0) {
    return `Your cart is now empty. No order was placed.`;
  }
  const lines = items.map(
    (item) =>
      `- ${item.quantity} × ${item.name} (${item.id}) — ₹${item.line_total}`
  );
  const warnings =
    Array.isArray(payload.warnings) && payload.warnings.length > 0
      ? `\nWarnings: ${payload.warnings.map((w) => w.message).join('; ')}`
      : '';
  return `Cart ${action}:\n${lines.join('\n')}\nTotal: ₹${payload.total}, ETA: ${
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
  const overBudget =
    payload.over_budget === true
      ? ` This total is above your saved default budget of ₹${
          payload.default_budget ?? 'unknown'
        }; confirming explicitly acknowledges the displayed overage.`
      : '';
  return `Order preview (not yet an order):\n${lines.join('\n')}\nTotal: ₹${
    payload.total
  }, ETA: ${payload.eta_minutes ?? 'unknown'} min.${warnings}${overBudget} Confirm explicitly if you want to proceed.`;
}

export function formatReconfirmResponse(payload) {
  return `${formatPreviewResponse(
    payload
  )} This order total is above ₹2000, so a second explicit confirmation is required. Reply yes again (or confirm) to place the order. No order has been placed yet.`;
}

export function customerOrderStatus(status) {
  return {
    PLACED: 'Order received',
    ACCEPTED: 'Restaurant accepted your order',
    PREPARING: 'Your food is being prepared',
    OUT_FOR_DELIVERY: 'On the way',
    DELIVERED: 'Delivered',
    CANCELLED: 'Cancelled',
  }[status] || 'Status unavailable';
}

export function formatOrderResponse(payload, { cancelled = false } = {}) {
  if (!payload || payload.ok === false) {
    return `I couldn't ${cancelled ? 'cancel' : 'look up'} that order: ${safeErrorText(payload)} No change was confirmed.`;
  }
  const status = payload.status ?? 'UNKNOWN';
  const label = customerOrderStatus(status);
  if (cancelled) {
    if (status !== 'CANCELLED') {
      return `This order cannot be cancelled right now. ${label}. No change was made.`;
    }
    return `Your order has been cancelled. Total was ₹${payload.total}. You can see the update in Your orders.`;
  }
  return `${label}. Total: ₹${payload.total}. ${payload.eta_minutes != null ? `Estimated delivery: ${payload.eta_minutes} min. ` : ''}See your order progress below.`;
}

function selectCandidateFromText(text, candidateIds) {
  const value = String(text ?? '');
  const ids = Array.isArray(candidateIds)
    ? candidateIds.filter(
        (id) => typeof id === 'string' && /^D\d{4}$/i.test(id)
      )
    : [];
  if (ids.length === 0) return null;

  const ordinals = [
    [/\b(?:first|1st|option\s*1|number\s*1)\b/i, 0],
    [/\b(?:second|2nd|option\s*2|number\s*2)\b/i, 1],
    [/\b(?:third|3rd|option\s*3|number\s*3)\b/i, 2],
  ];
  for (const [pattern, index] of ordinals) {
    if (pattern.test(value) && ids[index]) return ids[index].toUpperCase();
  }
  if (
    ids.length === 1 &&
    /\b(?:it|that|this|one)\b/i.test(value) &&
    /\b(?:add|order|take|accept|choose|get|go\s+with)\b/i.test(value)
  ) {
    return ids[0].toUpperCase();
  }
  return null;
}

function eligibleDishesFromSearch(payload) {
  const restaurants = Array.isArray(payload?.restaurants)
    ? payload.restaurants
    : [];
  const dishes = [];
  for (const restaurant of restaurants) {
    const items = Array.isArray(restaurant?.dishes) ? restaurant.dishes : [];
    for (const dish of items) {
      if (dish && typeof dish.id === 'string') {
        dishes.push({
          ...dish,
          restaurant_id: dish.restaurant_id ?? restaurant.id,
          restaurant_name: restaurant.name ?? null,
        });
      }
    }
  }
  return dishes;
}

function baseDishQuery(name) {
  if (typeof name !== 'string') return null;
  const cleaned = name
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\b(?:regular|special|combo|large|small|medium)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length > 0 ? cleaned : null;
}

function formatAlternativeDishes(dishes) {
  return dishes
    .slice(0, 3)
    .map(
      (dish) =>
        `- ${dish.name} (${dish.id}) from ${
          dish.restaurant_name ?? dish.restaurant_id
        } (${dish.restaurant_id}) — ₹${dish.price}, spice ${dish.spice_level}/5, ETA ${dish.eta_minutes} min`
    )
    .join('\n');
}

export async function planUsualTurn({
  executeTool,
  usual,
  constraints,
  query,
  explicitQuantity = false,
}) {
  if (!usual) {
    return {
      assistantText:
        "I don't have any past non-cancelled orders to base a usual on yet. Tell me what dish or cuisine you'd like, or share a dish id.",
      outcome: 'clarify',
      events: [],
      records: [],
    };
  }

  const records = [];
  async function call(name, args) {
    const result = await executeTool(name, args, { source: 'rules' });
    records.push(result);
    return result;
  }

  const priorReference = `prior order ${usual.priorOrderId}${
    usual.priorPlacedAt ? ` placed ${usual.priorPlacedAt}` : ''
  }`;
  const usualLabel = `${usual.dishName} (${usual.dishId}) from ${
    usual.restaurantName ?? usual.restaurantId
  } (${usual.restaurantId})`;

  // Recheck the current catalogue, city, availability, diet, allergens, price
  // and active constraints through the real MCP tool surface.
  const revalidation = await call('search_restaurants', {
    restaurant_id: usual.restaurantId,
    query: usual.dishId,
  });
  if (!revalidation.ok) {
    return {
      assistantText: `I couldn't verify whether your usual ${usualLabel} is currently available: ${safeErrorText(
        revalidation.payload
      )} I have not changed your cart or placed anything.`,
      outcome: 'safe_fallback',
      events: [],
      records,
    };
  }
  const currentDish = eligibleDishesFromSearch(revalidation.payload).find(
    (dish) => dish.id.toUpperCase() === usual.dishId.toUpperCase()
  );

  if (!currentDish) {
    const alternatives = await call('search_restaurants', {
      ...(query ? { query } : {}),
    });
    const alternativeDishes = alternatives.ok
      ? eligibleDishesFromSearch(alternatives.payload)
      : [];
    if (!alternatives.ok) {
      return {
        assistantText: `Your usual ${usualLabel}, based on ${priorReference}, is not currently eligible with your current profile, availability or constraints. I couldn't load safe alternatives right now. I have not changed your cart or placed anything.`,
        outcome: 'safe_fallback',
        events: [],
        records,
      };
    }
    const alternativeText =
      alternativeDishes.length > 0
        ? ` Safe alternatives for your current constraints include:\n${formatAlternativeDishes(
            alternativeDishes
          )}\nReply with a dish id (or say "accept ${alternativeDishes[0].id}") if you want me to prepare a fresh preview.`
        : ' I could not find an eligible alternative for your current constraints. Tell me one specific dish, cuisine or restaurant to try instead.';
    return {
      assistantText: `Your usual ${usualLabel}, based on ${priorReference}, is not currently eligible with your current profile, availability or constraints.${alternativeText} I have not changed your cart or placed anything.`,
      outcome: 'clarify',
      events: [],
      records,
    };
  }

  // Add the revalidated dish and prepare a fresh preview; placement still
  // requires a separate explicit human approval turn. Do not replay old cart
  // quantities unless the current message explicitly requested one.
  const quantity =
    explicitQuantity === true && constraints.quantity > 1
      ? constraints.quantity
      : 1;
  const addResult = await call('add_to_cart', {
    dish_id: currentDish.id,
    quantity,
    operation: 'add',
  });
  if (!addResult.ok) {
    return {
      assistantText: `Your usual ${usualLabel}, based on ${priorReference}, is currently eligible, but I could not prepare it in your cart: ${safeErrorText(
        addResult.payload
      )} Your cart was not changed and no order was placed.`,
      outcome: 'safe_fallback',
      events: [],
      records,
    };
  }

  const preview = await call('preview_order', {});
  if (!preview.ok) {
    return {
      assistantText: `I added your usual ${usualLabel} based on ${priorReference}, but I could not prepare a preview: ${safeErrorText(
        preview.payload
      )} No order was placed.`,
      outcome: 'safe_fallback',
      events: [],
      records,
    };
  }

  return {
    assistantText: `Based on your ${priorReference}, your usual is ${usualLabel}. I rechecked current price, city, availability, diet and allergens with the live catalogue. ${formatPreviewResponse(
      preview.payload
    )} No order has been placed yet.`,
    outcome: 'preview_ready',
    events: [],
    records,
    preview: preview.payload,
  };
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
  explicitQuantity = false,
}) {
  const events = [];
  const records = [];
  async function call(name, args) {
    const result = await executeTool(name, args, { source: 'rules' });
    records.push(result);
    return result;
  }

  async function searchWithAlternatives(queryValue, intentForFormat) {
    const search = await call('search_restaurants', {
      ...(queryValue ? { query: queryValue } : {}),
      ...(constraints.preferredCuisine
        ? { cuisine: constraints.preferredCuisine }
        : {}),
    });
    if (!search.ok) {
      return {
        assistantText: formatSearchResponse(search.payload, {
          intent: intentForFormat,
        }),
        outcome: 'safe_fallback',
      };
    }
    const hasMatches =
      Array.isArray(search.payload.restaurants) &&
      search.payload.restaurants.length > 0;
    if (hasMatches) {
      if (intentForFormat === 'order') {
        const candidates = eligibleDishesFromSearch(search.payload).filter(dish => {
          if (/\bbiryanis?\b/i.test(userText) && !/\bbiryani\b/i.test(dish.name)) return false;
          return !queryValue || dish.name.toLowerCase().includes(queryValue.toLowerCase()) ||
            (/\bfrom\b/i.test(userText) && dish.restaurant_name?.toLowerCase().includes(queryValue.toLowerCase()));
        });
        const candidate = candidates[0];
        if (candidate) {
          // This is merely an editable cart and preview, never a placement.
          // Actual eligibility, quantity and budget are validated by MCP.
          const add = await call('add_to_cart', { dish_id: candidate.id, operation: 'add', quantity: constraints.quantity || 1 });
          if (!add.ok) return { assistantText: formatCartResponse(add.payload), outcome: 'safe_fallback' };
          const review = await call('preview_order', {});
          return { assistantText: formatPreviewResponse(review.payload), outcome: review.ok ? 'preview_ready' : 'safe_fallback', preview: review.ok ? review.payload : null };
        }
      }
      return {
        assistantText: formatSearchResponse(search.payload, {
          intent: intentForFormat,
        }),
        outcome: 'informational',
      };
    }
    if (!queryValue) {
      return {
        assistantText: formatSearchResponse(search.payload, {
          intent: intentForFormat,
        }),
        outcome: 'clarify',
      };
    }
    // Never silently substitute for an unknown dish/restaurant: surface real
    // eligible alternatives and wait for the user's explicit acceptance.
    const alternatives = await call('search_restaurants', {
      ...(constraints.preferredCuisine
        ? { cuisine: constraints.preferredCuisine }
        : {}),
    });
    const alternativeDishes = alternatives.ok
      ? eligibleDishesFromSearch(alternatives.payload)
      : [];
    if (alternatives.ok && alternativeDishes.length > 0) {
      return {
        assistantText: `I couldn't find an eligible match for "${queryValue}" with your current constraints. I have not changed your cart or placed anything. Eligible alternatives from the live catalogue are:\n${formatAlternativeDishes(
          alternativeDishes
        )}\nReply with a dish id (or say "accept ${alternativeDishes[0].id}") if you want me to prepare a fresh preview.`,
        outcome: 'clarify',
      };
    }
    return {
      assistantText: formatSearchResponse(search.payload, {
        intent: intentForFormat,
      }),
      outcome: 'clarify',
    };
  }

  if (intent === 'preview') {
    const review = await call('preview_order', {});
    return {
      assistantText: formatPreviewResponse(review.payload),
      outcome: review.ok ? 'preview_ready' : 'safe_fallback',
      preview: review.ok ? review.payload : null,
      events,
      records,
    };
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
    const quantity = explicitQuantity && Number.isInteger(constraints.quantity) &&
      constraints.quantity >= 1 && constraints.quantity <= 50 ? constraints.quantity : null;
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
    if (
      update.ok &&
      /\b(?:yes|confirm|confirmed|order|place|checkout|approve)\b/i.test(
        userText
      )
    ) {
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
      assistantText: formatCartResponse(update.payload),
      outcome: update.ok ? 'cart_updated' : 'safe_fallback',
      events,
      records,
    };
  }

  if (intent === 'cart_edit') {
    const explicitDishIds = [
      ...userText.matchAll(/\bD\d{4}\b/gi),
    ].map((match) => match[0].toUpperCase());
    const explicitDishId = explicitDishIds[0] ?? null;
    const swapRequested =
      /\b(?:swap|replace)\b/i.test(userText) ||
      (/\b(?:change|switch)\b/i.test(userText) &&
        /\b(?:for|to)\b/i.test(userText));
    const previewAfterEdit =
      /\b(?:order|buy|checkout|place|accept|confirm|yes|take|choose|pick|select)\b/i.test(
        userText
      );

    if (swapRequested && explicitDishIds.length >= 2) {
      const replaceResult = await call('add_to_cart', {
        dish_id: explicitDishIds[0],
        operation: 'replace',
        replacement_dish_id: explicitDishIds[1],
      });
      if (!replaceResult.ok) {
        return {
          assistantText: formatCartResponse(replaceResult.payload),
          outcome: 'safe_fallback',
          events,
          records,
        };
      }
      const preview = await call('preview_order', {});
      return {
        assistantText: formatPreviewResponse(preview.payload),
        outcome: preview.ok ? 'preview_ready' : 'safe_fallback',
        events,
        records,
        preview: preview.ok ? preview.payload : null,
      };
    }

    if (swapRequested) {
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
      if (items.length === 0) {
        return {
          assistantText:
            'Your cart is empty, so there is nothing to swap yet. Tell me what you would like to order and I can prepare a preview.',
          outcome: 'clarify',
          events,
          records,
        };
      }
      const target = explicitDishId
        ? items.find((item) => item.id.toUpperCase() === explicitDishId) ?? null
        : items.length === 1
          ? items[0]
          : null;
      if (!target) {
        return {
          assistantText:
            'Which cart item should I replace? Please share the dish id.',
          outcome: 'clarify',
          events,
          records,
        };
      }

      const restaurantId = cartResult.payload.restaurant?.id;
      const familyQuery = query ?? baseDishQuery(target.name);
      let search = await call('search_restaurants', {
        ...(familyQuery ? { query: familyQuery } : {}),
        ...(restaurantId ? { restaurant_id: restaurantId } : {}),
      });
      let candidates = search.ok
        ? eligibleDishesFromSearch(search.payload).filter(
            (dish) => dish.id.toUpperCase() !== target.id.toUpperCase()
          )
        : [];
      if (candidates.length === 0 && familyQuery && restaurantId) {
        search = await call('search_restaurants', {
          restaurant_id: restaurantId,
        });
        candidates = search.ok
          ? eligibleDishesFromSearch(search.payload).filter(
              (dish) => dish.id.toUpperCase() !== target.id.toUpperCase()
            )
          : [];
      }
      if (candidates.length === 0) {
        return {
          assistantText:
            'I could not find an eligible dish matching your constraints at the same restaurant to swap in. Your cart is unchanged and no order was placed.',
          outcome: 'informational',
          events,
          records,
        };
      }
      // When the user did not name a replacement query, prefer candidates that
      // share a meaningful name token with the current dish (for example
      // "paneer") before falling back to the broad restaurant list.
      if (!query && candidates.length > 1) {
        const tokens = (baseDishQuery(target.name) ?? '')
          .toLowerCase()
          .split(/\s+/)
          .filter((token) => token.length >= 3);
        if (tokens.length > 0) {
          const related = candidates.filter(
            (dish) =>
              typeof dish.name === 'string' &&
              tokens.some((token) => dish.name.toLowerCase().includes(token))
          );
          if (related.length > 0) {
            candidates = [
              ...related,
              ...candidates.filter((dish) => !related.includes(dish)),
            ];
          }
        }
      }
      const replacement = candidates[0];
      const replaceResult = await call('add_to_cart', {
        dish_id: target.id,
        operation: 'replace',
        replacement_dish_id: replacement.id,
        quantity: target.quantity,
      });
      if (!replaceResult.ok) {
        return {
          assistantText: formatCartResponse(replaceResult.payload),
          outcome: 'safe_fallback',
          events,
          records,
        };
      }
      const preview = await call('preview_order', {});
      return {
        assistantText: `Replaced ${target.name} (${target.id}) with ${replacement.name} (${replacement.id}), keeping quantity ${target.quantity}. ${formatPreviewResponse(
          preview.payload
        )}`,
        outcome: preview.ok ? 'preview_ready' : 'safe_fallback',
        events,
        records,
        preview: preview.ok ? preview.payload : null,
      };
    }

    const selectedCandidate = selectCandidateFromText(
      userText,
      state.lastCandidateIds
    );
    const dishId = explicitDishId ?? selectedCandidate;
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
      if (previewAfterEdit) {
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

    if (
      state.lastCandidateIds.length > 0 &&
      /\b(?:add|order|take|accept|choose|get)\b/i.test(userText) &&
      /\b(?:it|that|this|one|first|second|third|option)\b/i.test(userText)
    ) {
      return {
        assistantText: `Which candidate dish should I use? Recent candidates: ${state.lastCandidateIds
          .slice(0, 5)
          .join(', ')}. Please share one dish id.`,
        outcome: 'clarify',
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
    const fallback = await searchWithAlternatives(query, 'search');
    return { ...fallback, events, records };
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

  const result = await searchWithAlternatives(query, intent);
  return { ...result, events, records };
}
