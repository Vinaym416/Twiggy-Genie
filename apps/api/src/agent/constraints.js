import {
  normalizeAllergen,
  normalizeCity,
  normalizeDiet,
} from '../policy/normalization.js';

const DIET_STRICTNESS = Object.freeze({
  nonveg: 0,
  eggetarian: 1,
  veg: 2,
  jain: 3,
});

const KNOWN_CUISINES = Object.freeze([
  'Biryani',
  'Chinese',
  'Desserts',
  'Healthy',
  'North Indian',
  'Seafood',
  'South Indian',
  'Street Food',
]);

const NUMBER_WORDS = Object.freeze({
  one: 1,
  ek: 1,
  two: 2,
  do: 2,
  three: 3,
  teen: 3,
  four: 4,
  chaar: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
});

const COMMON_ALLERGEN_WORDS = Object.freeze([
  'gluten',
  'wheat',
  'tree nut',
  'tree nuts',
  'nut',
  'nuts',
  'peanut',
  'peanuts',
  'moongfali',
  'mungfali',
  'soy',
  'soya',
  'dairy',
  'milk',
  'egg',
  'eggs',
  'shellfish',
  'shrimp',
  'prawn',
  'prawns',
]);

const STOPWORDS = new Set([
  'a',
  'add',
  'allergic',
  'allergy',
  'am',
  'an',
  'and',
  'are',
  'arrive',
  'arrives',
  'arriving',
  'lunch',
  'dinner',
  'breakfast',
  'light',
  'as',
  'at',
  'be',
  'budget',
  'buy',
  'by',
  'can',
  'change',
  'clear',
  'could',
  'delete',
  'deliver',
  'delivery',
  'do',
  'eat',
  'empty',
  'find',
  'first',
  'food',
  'for',
  'from',
  'get',
  'give',
  'go',
  'haan',
  'have',
  'hey',
  'hello',
  'namaste',
  'mujhe',
  'chahiye',
  'dikhao',
  'batao',
  'dijiye',
  'dena',
  'dalna',
  'daalna',
  'wala',
  'wali',
  'wale',
  'mere',
  'liye',
  'hai',
  'hona',
  'mangwa',
  'bina',
  'hi',
  'i',
  'in',
  'is',
  'it',
  'just',
  'karo',
  'kar',
  'ke',
  'ki',
  'ko',
  'kuch',
  'less',
  'like',
  'make',
  'me',
  'mein',
  'mood',
  'my',
  'need',
  'nice',
  'no',
  'not',
  'of',
  'office',
  'on',
  'one',
  'option',
  'options',
  'or',
  'order',
  'party',
  'pick',
  'please',
  'recommend',
  'remove',
  'replace',
  'search',
  'second',
  'set',
  'show',
  'select',
  'some',
  'something',
  'spicy',
  'suggest',
  'swap',
  'take',
  'teekha',
  'than',
  'that',
  'the',
  'third',
  'this',
  'to',
  'under',
  'usual',
  'want',
  'with',
  'without',
  'within',
  'would',
  'yes',
  'you',
  'accept',
  'choose',
]);

export function emptyConstraints() {
  return {
    diet: null,
    excludedAllergens: [],
    maxTotal: null,
    maxEta: null,
    minSpice: null,
    maxSpice: null,
    quantity: 1,
    preferredCuisine: null,
  };
}

export function strictestDiet(...diets) {
  let best = null;
  let bestRank = -1;
  for (const raw of diets) {
    if (typeof raw !== 'string' || raw.trim() === '') continue;
    const diet = normalizeDiet(raw);
    const rank = DIET_STRICTNESS[diet];
    if (rank === undefined) continue;
    if (rank > bestRank) {
      best = diet;
      bestRank = rank;
    }
  }
  return best;
}

function cleanPositiveInt(value, { min = 1, max = 1_000_000 } = {}) {
  return Number.isInteger(value) && value >= min && value <= max ? value : null;
}

function dedupeStrings(values) {
  return [...new Set(values)];
}

export function normalizeConstraints(input) {
  const base = emptyConstraints();
  if (!input || typeof input !== 'object' || Array.isArray(input)) return base;

  const diet =
    typeof input.diet === 'string' ? strictestDiet(input.diet) : null;
  const excludedAllergens = dedupeStrings(
    (Array.isArray(input.excludedAllergens) ? input.excludedAllergens : [])
      .map((value) => normalizeAllergen(value))
      .filter(Boolean)
  );
  const quantity = cleanPositiveInt(input.quantity, { min: 1, max: 50 });

  return {
    diet,
    excludedAllergens,
    maxTotal: cleanPositiveInt(input.maxTotal, { max: 1_000_000 }),
    maxEta: cleanPositiveInt(input.maxEta, { max: 1440 }),
    minSpice: cleanPositiveInt(input.minSpice, { min: 0, max: 5 }),
    maxSpice: cleanPositiveInt(input.maxSpice, { min: 0, max: 5 }),
    quantity: quantity ?? 1,
    preferredCuisine: KNOWN_CUISINES.includes(input.preferredCuisine)
      ? input.preferredCuisine
      : null,
  };
}

// Merge conversational constraints. Hard constraints can only become stricter:
// ceilings take the minimum, diets the strictest, allergens are unioned.
// Quantity and an explicit spice preference are the latest values, so follow-ups
// such as "swap for something less spicy" can adjust preference without
// relaxing safety ceilings, diet or allergens.
export function mergeConstraints(existingInput, incomingInput) {
  const existing = normalizeConstraints(existingInput);
  const incoming = normalizeConstraints(incomingInput);
  const hasIncomingQuantity =
    incomingInput &&
    typeof incomingInput === 'object' &&
    incomingInput.quantity != null;
  const incomingSpiceProvided =
    incomingInput &&
    typeof incomingInput === 'object' &&
    (incomingInput.minSpice != null || incomingInput.maxSpice != null);
  const incomingSpiceValid = !(
    incoming.minSpice != null &&
    incoming.maxSpice != null &&
    incoming.minSpice > incoming.maxSpice
  );
  const useIncomingSpice = Boolean(incomingSpiceProvided && incomingSpiceValid);

  const effectiveMinSpice = useIncomingSpice
    ? incoming.minSpice
    : existing.minSpice;
  const maxSpice = useIncomingSpice ? incoming.maxSpice : existing.maxSpice;

  const maxTotalCandidates = [existing.maxTotal, incoming.maxTotal].filter(
    (value) => value != null
  );
  const maxEtaCandidates = [existing.maxEta, incoming.maxEta].filter(
    (value) => value != null
  );

  return {
    diet: strictestDiet(existing.diet, incoming.diet),
    excludedAllergens: dedupeStrings([
      ...existing.excludedAllergens,
      ...incoming.excludedAllergens,
    ]),
    maxTotal:
      maxTotalCandidates.length > 0 ? Math.min(...maxTotalCandidates) : null,
    maxEta:
      maxEtaCandidates.length > 0 ? Math.min(...maxEtaCandidates) : null,
    minSpice: effectiveMinSpice,
    maxSpice,
    quantity: hasIncomingQuantity ? incoming.quantity : existing.quantity,
    preferredCuisine:
      incoming.preferredCuisine ?? existing.preferredCuisine ?? null,
  };
}

export function profileConstraints(profile) {
  if (!profile || typeof profile !== 'object') return emptyConstraints();
  const constraints = emptyConstraints();
  constraints.diet = strictestDiet(profile.diet);
  constraints.excludedAllergens = dedupeStrings(
    (Array.isArray(profile.allergens) ? profile.allergens : [])
      .map((value) => normalizeAllergen(value))
      .filter(Boolean)
  );
  return constraints;
}

export function effectiveConstraints(profile, conversationConstraints) {
  const profilePart = profileConstraints(profile);
  const conversationPart = normalizeConstraints(conversationConstraints);
  return mergeConstraints(profilePart, conversationPart);
}

function parseAllergenNegations(text) {
  const found = [];
  const words = COMMON_ALLERGEN_WORDS.join('|');
  const negationPattern = new RegExp(
    `\\b(?:no|without|bina|avoid|excluding|exclude|free\\s+(?:of|from)|allergic\\s+to|allergy\\s+to)\\s+((?:(?:${words})[\\s,]*(?:and\\s+)?)+)`,
    'gi'
  );
  for (const match of text.matchAll(negationPattern)) {
    const phrase = match[1];
    for (const word of COMMON_ALLERGEN_WORDS) {
      const pattern = new RegExp(`\\b${word}\\b`, 'i');
      if (pattern.test(phrase)) {
        const canonical = normalizeAllergen(word);
        if (canonical) found.push(canonical);
      }
    }
  }

  for (const match of text.matchAll(
    /\b([a-z]+)\s+(?:nahi|nahin|nai|mat)\b/gi
  )) {
    const canonical = normalizeAllergen(match[1]);
    if (canonical) found.push(canonical);
  }

  for (const match of text.matchAll(
    /\b([a-z]+)\s+(?:(?:se|ki)\s+)?allergy\b/gi
  )) {
    const canonical = normalizeAllergen(match[1]);
    if (canonical) found.push(canonical);
  }

  for (const match of text.matchAll(/\b(gluten|wheat|tree[-\s]*nuts?|peanuts?|soy|soya|dairy|milk|eggs?|shellfish|shrimp|prawns?)[-\s]+free\b/gi)) {
    const canonical = normalizeAllergen(match[1]);
    if (canonical) found.push(canonical);
  }
  return dedupeStrings(found);
}

function parseBudget(text) {
  const patterns = [
    /(?:under|below|less\s+than|max(?:imum)?(?:\s+budget)?|budget(?:\s+of)?|up\s*to|upto|within)\s*(?:₹|rs\.?|inr)?\s*(\d{2,6})\b(?!\s*(?:min|mins|minute|minutes|hr|hrs|hour|hours))/i,
    /(?:₹|rs\.?|inr)\s*(\d{2,6})\b/i,
    /(\d{2,6})\s*(?:ke\s+andar|ke\s+andhar|se\s+kam|tak\s+budget|budget\s+mein|budget\s+me)\b/i,
  ];
  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (!match) continue;
    const value = Number.parseInt(match[1], 10);
    if (Number.isInteger(value) && value >= 1 && value <= 1_000_000) {
      return value;
    }
  }
  return null;
}

function parseEta(text) {
  const patterns = [
    /(?:in|within|under|by)\s+(\d{1,3})\s*(?:min|mins|minute|minutes)\b/i,
    /(\d{1,3})\s*(?:min|mins|minute|minutes)\s*(?:me|mein|tak|ke\s+andar)\b/i,
  ];
  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (!match) continue;
    const value = Number.parseInt(match[1], 10);
    if (Number.isInteger(value) && value >= 1 && value <= 1440) {
      return value;
    }
  }
  return null;
}

function parseQuantity(text) {
  const word = '(?:\\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|ek|do|teen|chaar)';
  const patterns = [
    new RegExp(`\\bmake\\s+it\\s+(${word})\\b`, 'i'),
    new RegExp(`\\bchange\\s+(?:it\\s+)?to\\s+(${word})\\b`, 'i'),
    new RegExp(`\\bset\\s+(?:the\\s+)?quantity\\s*(?:to\\s+)?(${word})\\b`, 'i'),
    new RegExp(`\\b(?:for|order|add|get)\\s+(${word})\\b(?!\\s*(?:people|persons|rupees|rs|inr|min|mins|minutes|km|hours))`, 'i'),
    new RegExp(`\\b(${word})\\s+(?:plates?|portions?|bowls?|servings?|items?|pcs|pieces?)\\b`, 'i'),
  ];
  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (!match) continue;
    const token = match[1].toLowerCase();
    const value = /^\d+$/.test(token)
      ? Number.parseInt(token, 10)
      : NUMBER_WORDS[token];
    if (Number.isInteger(value) && value >= 1 && value <= 50) return value;
  }
  const hindiAdjustment = text.trim().match(/^(ek|do|teen|chaar|\d{1,2})\s+kar\s*do[.!\s]*$/i);
  if (hindiAdjustment) {
    const value = NUMBER_WORDS[hindiAdjustment[1].toLowerCase()] ?? Number(hindiAdjustment[1]);
    if (Number.isInteger(value) && value >= 1 && value <= 50) return value;
  }
  return null;
}

function parseSpice(text) {
  const value = String(text ?? '');
  if (
    /\b(?:very\s+spicy|extra\s+spicy|bahut\s+teekha|thoda\s+aur\s+teekha|too\s+spicy)\b/i.test(
      value
    )
  ) {
    return { minSpice: 4, maxSpice: null };
  }

  const mild =
    /\b(?:mild|not\s+spicy|no\s+spice|without\s+spice|kam\s+teekha)\b/i.test(
      value
    );
  const lessSpicy =
    /\b(?:less\s+spicy|less\s+teekha|milder|thoda\s+(?:spicy|teekha)|little\s+spicy|little\s+teekha)\b/i.test(
      value
    );
  const medium = /\bmedium\s+spic(?:e|y)\b/i.test(value);
  const hotText = value
    .replace(
      /\b(?:not\s+spicy|no\s+spice|without\s+spice|mild|kam\s+teekha)\b/gi,
      ' '
    )
    .replace(
      /\b(?:less\s+spicy|less\s+teekha|milder|thoda\s+(?:spicy|teekha)|little\s+spicy|little\s+teekha)\b/gi,
      ' '
    )
    .replace(/\bmedium\s+spic(?:e|y)\b/gi, ' ');
  const hot = /\b(?:spicy|teekha|tikha|mirchi|hot)\b/i.test(hotText);

  if (mild && hot) return { minSpice: 3, maxSpice: 1 };
  if (lessSpicy && hot) return { minSpice: 3, maxSpice: 2 };
  if (mild) return { minSpice: null, maxSpice: 1 };
  if (lessSpicy) return { minSpice: null, maxSpice: 2 };
  if (medium) return { minSpice: 2, maxSpice: 3 };
  if (hot) return { minSpice: 3, maxSpice: null };
  return { minSpice: null, maxSpice: null };
}

function parseDiet(text) {
  const diets = [];
  const nonVegPattern = /\bnon[-\s]?veg(?:etarian)?\b/i;
  if (/\b(?:jain|jain\s+food|jain\s+only)\b/i.test(text)) diets.push('jain');
  if (/\b(?:eggetarian|eggitarian|egg\s+vegetarian)\b/i.test(text)) {
    diets.push('eggetarian');
  }
  if (nonVegPattern.test(text)) {
    diets.push('nonveg');
  }
  const vegText = text.replace(
    /\bnon[-\s]?veg(?:etarian)?\b/gi,
    ' '
  );
  if (/\b(?:veg|vegetarian|pure\s+veg|veg\s+only)\b/i.test(vegText)) {
    diets.push('veg');
  }
  return strictestDiet(...diets);
}

function parseCuisine(text) {
  const lower = text.toLowerCase();
  if (/\bdesserts?\b/i.test(text)) return 'Desserts';
  for (const cuisine of KNOWN_CUISINES) {
    if (lower.includes(cuisine.toLowerCase())) return cuisine;
  }
  return null;
}

function extractRemainderQuery(text, constraints, unknownAllergens) {
  let remainder = text;
  const stripPatterns = [
    /\b(?:gluten|wheat|tree[-\s]*nuts?|peanuts?|soy|soya|dairy|milk|eggs?|shellfish|shrimp|prawns?)[-\s]+free\b/gi,
    /\bdesserts?\b/gi,
    /\b(?:very\s+spicy|extra\s+spicy|too\s+spicy|bahut\s+teekha|thoda\s+aur\s+teekha|not\s+spicy|no\s+spice|without\s+spice|less\s+spicy|less\s+teekha|thoda\s+spicy|thoda\s+teekha|little\s+spicy|little\s+teekha|milder|mild|kam\s+teekha|medium\s+spic(?:e|y)|spicy|teekha|tikha|mirchi|hot)\b/gi,
    /\b(?:jain|jain\s+food|jain\s+only|eggetarian|eggitarian|egg\s+vegetarian|non[-\s]?vegetarian|non[-\s]?veg|vegetarian|pure\s+veg|veg\s+only|veg)\b/gi,
    /\b(?:no|without|bina|avoid|excluding|exclude|free\s+(?:of|from)|allergic\s+to|allergy\s+to)\s+(?:(?:gluten|wheat|tree\s*nut|tree\s*nuts|nut|nuts|peanut|peanuts|moongfali|mungfali|soy|soya|dairy|milk|egg|eggs|shellfish|shrimp|prawn|prawns)[\s,]*(?:and\s+)?)+/gi,
    /\b[a-z]+\s+(?:nahi|nahin|nai|mat)\b/gi,
    /\b[a-z]+\s+(?:(?:se|ki)\s+)?allergy\b/gi,
    /(?:under|below|less\s+than|max(?:imum)?(?:\s+budget)?|budget(?:\s+of)?|up\s*to|upto|within)\s*(?:₹|rs\.?|inr)?\s*\d{2,6}\b/gi,
    /(?:₹|rs\.?|inr)\s*\d{2,6}\b/gi,
    /\d{2,6}\s*(?:ke\s+andar|ke\s+andhar|se\s+kam|tak\s+budget|budget\s+mein|budget\s+me)\b/gi,
    /(?:in|within|under|by)\s+\d{1,3}\s*(?:min|mins|minute|minutes)\b/gi,
    /\d{1,3}\s*(?:min|mins|minute|minutes)\s*(?:me|mein|tak|ke\s+andar)\b/gi,
    /\bmake\s+it\s+(?:\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten)\b/gi,
    /\bset\s+(?:the\s+)?quantity\s*(?:to\s+)?(?:\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten)\b/gi,
    /\b(?:ek|do|teen|chaar|\d{1,2})\s+kar\s*do\b/gi,
    /\b(?:ek|do|teen|chaar|one|two|three|four|\d{1,2})\s+(?:plates?|portions?|bowls?|servings?|items?|pcs|pieces?)\b/gi,
    /\b(?:for|order|add|get)\s+(?:\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten)\b/gi,
    new RegExp(`\\b(?:${KNOWN_CUISINES.join('|')})\\b`, 'gi'),
    /\b(?:bengaluru|bangalore|mumbai|delhi|hyderabad|chennai|pune)\b/gi,
  ];
  for (const pattern of stripPatterns) {
    remainder = remainder.replace(pattern, ' ');
  }
  for (const allergen of unknownAllergens) {
    remainder = remainder.replace(new RegExp(`\\b${allergen}\\b`, 'gi'), ' ');
  }

  const tokens = remainder
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .map((token) => token.replace(/^-+|-+$/g, ''))
    .filter((token) => token.length >= 3 && !STOPWORDS.has(token))
    .map((token) => {
      if (token.length > 4 && token.endsWith('s') && !token.endsWith('ss')) {
        return token.slice(0, -1);
      }
      return token;
    });

  const query = dedupeStrings(tokens).join(' ').trim();
  return query.length > 0 ? query.slice(0, 100) : null;
}

export function extractConstraints(textInput) {
  const text = typeof textInput === 'string' ? textInput : '';
  const constraints = emptyConstraints();
  let quantity = null;
  const excludedAllergens = parseAllergenNegations(text);
  const diet = parseDiet(text);
  const maxTotal = parseBudget(text);
  const maxEta = parseEta(text);
  quantity = parseQuantity(text);
  const spice = parseSpice(text);
  const preferredCuisine = parseCuisine(text);

  const knownAllergenFound = excludedAllergens.length > 0;
  const unknownAllergens = [];

  // Conservative: only flag unknown allergy terms when the user explicitly says
  // "allergic to"/"allergy". "No onion" is left to clarification/tool filters.
  for (const match of text.matchAll(
    /\b(?:allergic\s+to|allergy\s+to|allergy)\s+([a-z][a-z\s]{1,30})/gi
  )) {
    const phrase = match[1].trim().toLowerCase();
    const firstWord = phrase.split(/\s+/)[0];
    const restTwo = phrase.split(/\s+/).slice(0, 2).join(' ');
    if (
      !normalizeAllergen(firstWord) &&
      !normalizeAllergen(restTwo) &&
      !/\b(?:food|allergen)\b/i.test(firstWord)
    ) {
      unknownAllergens.push(firstWord);
    }
  }

  for (const match of text.matchAll(/\b([a-z]+)\s+(?:se|ki)\s+allergy\b/gi)) {
    if (!normalizeAllergen(match[1])) unknownAllergens.push(match[1].toLowerCase());
  }

  constraints.diet = diet;
  constraints.excludedAllergens = excludedAllergens;
  constraints.maxTotal = maxTotal;
  constraints.maxEta = maxEta;
  constraints.minSpice = spice.minSpice;
  constraints.maxSpice = spice.maxSpice;
  constraints.quantity = quantity;
  constraints.preferredCuisine = preferredCuisine;
  constraints.unknownAllergens = dedupeStrings(unknownAllergens);

  const spiceContradiction =
    constraints.minSpice != null &&
    constraints.maxSpice != null &&
    constraints.minSpice > constraints.maxSpice;

  const query = extractRemainderQuery(
    text,
    constraints,
    constraints.excludedAllergens
  );

  return {
    constraints,
    query,
    hasConstraint: Boolean(
      diet ||
        knownAllergenFound ||
        maxTotal != null ||
        maxEta != null ||
        constraints.minSpice != null ||
        constraints.maxSpice != null ||
        quantity != null ||
        preferredCuisine ||
        query
    ),
    contradictions: [
      ...(spiceContradiction ? ['SPICE_RANGE_EMPTY'] : []),
      ...(unknownAllergens.length > 0 ? ['UNKNOWN_ALLERGEN'] : []),
    ],
    unknownAllergens,
    explicitQuantity: quantity != null,
  };
}

export function cityFromText(text) {
  for (const city of [
    'Bengaluru',
    'Mumbai',
    'Delhi',
    'Hyderabad',
    'Chennai',
    'Pune',
  ]) {
    if (new RegExp(`\\b${city}\\b`, 'i').test(text)) return normalizeCity(city);
  }
  return null;
}
