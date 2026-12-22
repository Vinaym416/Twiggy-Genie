import { normalizeAllergen, normalizeCity, normalizeDiet } from './normalization.js';

function compactUnknown(value) {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, '');
}

function dedupe(values) {
  return [...new Set(values)];
}

export function normalizeProfile(profile) {
  if (!profile || typeof profile !== 'object') {
    throw new TypeError('profile must be an object');
  }

  const knownAllergens = [];
  const unknownAllergens = [];
  const rawAllergens = Array.isArray(profile.allergens) ? profile.allergens : [];

  for (const raw of rawAllergens) {
    const canonical = normalizeAllergen(raw);
    if (canonical) {
      if (!knownAllergens.includes(canonical)) knownAllergens.push(canonical);
      continue;
    }
    const unknownKey = compactUnknown(raw);
    if (unknownKey && !unknownAllergens.includes(unknownKey)) {
      unknownAllergens.push(unknownKey);
    }
  }

  const budget = profile.budget ?? profile.defaultBudget ?? null;

  return {
    diet: normalizeDiet(profile.diet),
    city: normalizeCity(profile.city),
    allergens: dedupe([...knownAllergens, ...unknownAllergens]),
    knownAllergens,
    unknownAllergens,
    budget,
    defaultBudget: budget,
    address: profile.address,
    lat: profile.lat,
    lng: profile.lng,
  };
}

// Set-union of profile and request allergens. Unknown terms are reported
// separately so callers can refuse to assert allergen suitability.
export function excludedAllergens(profileInput, requestedAllergens = []) {
  const profile = normalizeProfile(profileInput);
  const known = new Set();
  const unknown = new Set();

  const add = (raw) => {
    const canonical = normalizeAllergen(raw);
    if (canonical) {
      known.add(canonical);
      return;
    }
    const unknownKey = compactUnknown(raw);
    if (unknownKey) unknown.add(unknownKey);
  };

  for (const allergen of profile.allergens) add(allergen);
  for (const allergen of Array.isArray(requestedAllergens) ? requestedAllergens : []) {
    add(allergen);
  }

  return {
    known: [...known].sort(),
    unknown: [...unknown].sort(),
  };
}
