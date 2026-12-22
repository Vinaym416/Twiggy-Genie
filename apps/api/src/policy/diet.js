import { normalizeDiet } from './normalization.js';

export function dishVegType(dish) {
  return dish?.vegType ?? dish?.veg_type ?? null;
}

export function dishJainFriendly(dish) {
  return (dish?.jainFriendly ?? dish?.jain_friendly) === true;
}

// Pure per-diet rule:
// veg: veg only; jain: veg AND jain_friendly; eggetarian: veg/egg;
// nonveg: all. Callers combine profile and request diets separately so an
// argument can never loosen the stored profile.
export function matchesDiet(dish, diet) {
  const type = dishVegType(dish);

  switch (normalizeDiet(diet)) {
    case 'veg':
      return type === 'veg';
    case 'jain':
      return type === 'veg' && dishJainFriendly(dish);
    case 'eggetarian':
      return type === 'veg' || type === 'egg';
    case 'nonveg':
      return type === 'veg' || type === 'egg' || type === 'nonveg';
    default:
      return false;
  }
}
