export const DIET_VALUES = ['veg', 'jain', 'eggetarian', 'nonveg'];
export const CITY_VALUES = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'];
export const ALLERGEN_VALUES = [
  'gluten',
  'tree_nut',
  'peanut',
  'soy',
  'dairy',
  'egg',
  'shellfish',
];

export const CITY_CENTERS = {
  Bengaluru: { lat: 12.9716, lng: 77.5946 },
  Mumbai: { lat: 19.076, lng: 72.8777 },
  Delhi: { lat: 28.6139, lng: 77.209 },
  Hyderabad: { lat: 17.385, lng: 78.4867 },
  Chennai: { lat: 13.0827, lng: 80.2707 },
  Pune: { lat: 18.5204, lng: 73.8567 },
};

const DIET_ALIASES = {
  veg: 'veg',
  vegetarian: 'veg',
  jain: 'jain',
  eggetarian: 'eggetarian',
  eggitarian: 'eggetarian',
  egg: 'eggetarian',
  nonveg: 'nonveg',
  nonvegetarian: 'nonveg',
};

const CITY_ALIASES = {
  bengaluru: 'Bengaluru',
  bangalore: 'Bengaluru',
  mumbai: 'Mumbai',
  bombay: 'Mumbai',
  delhi: 'Delhi',
  newdelhi: 'Delhi',
  hyderabad: 'Hyderabad',
  chennai: 'Chennai',
  madras: 'Chennai',
  pune: 'Pune',
};

const ALLERGEN_ALIASES = {
  gluten: 'gluten',
  treenut: 'tree_nut',
  treenuts: 'tree_nut',
  peanut: 'peanut',
  peanuts: 'peanut',
  moongfali: 'peanut',
  mungfali: 'peanut',
  soy: 'soy',
  soya: 'soy',
  dairy: 'dairy',
  milk: 'dairy',
  egg: 'egg',
  eggs: 'egg',
  shellfish: 'shellfish',
  shrimp: 'shellfish',
  prawn: 'shellfish',
  prawns: 'shellfish',
};

export function compactKey(value) {
  return value.trim().toLowerCase().replace(/[\s_-]+/g, '');
}

export function normalizeDiet(value) {
  if (typeof value !== 'string') return value;
  const key = compactKey(value);
  return DIET_ALIASES[key] ?? key;
}

export function normalizeCity(value) {
  if (typeof value !== 'string') return value;
  const key = compactKey(value);
  return CITY_ALIASES[key] ?? value.trim();
}

// Returns the canonical dataset allergen or null for ambiguous/unknown terms.
export function normalizeAllergen(value) {
  if (typeof value !== 'string') return null;
  const key = compactKey(value);
  return ALLERGEN_ALIASES[key] ?? null;
}
