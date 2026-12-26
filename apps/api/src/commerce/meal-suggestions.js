import { evaluateEligibility } from '../policy/eligibility.js';
import { calculateEta, haversineKm } from '../policy/eta.js';
import { rankCandidates } from '../policy/ranking.js';
import { normalizeProfile } from '../policy/profile.js';
import { toDishDto } from './dto.js';

// All six supported cities share India Standard Time. The injected server
// clock makes this deterministic and testable; no weather or extra LLM quota.
export function mealPeriod(now) {
  const hour = Number(new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata', hour: '2-digit', hourCycle: 'h23',
  }).format(now));
  if (hour >= 5 && hour < 11) return { period:'breakfast', label:'Breakfast picks', terms:['dosa','idli','upma','medu vada'] };
  if (hour >= 11 && hour < 16) return { period:'lunch', label:'Lunch picks', terms:['rice','biryani','khichdi','salad','bowl'] };
  if (hour >= 16 && hour < 19) return { period:'snack', label:'Evening snack picks', terms:['chaat','pav','puri','dabeli','roll'] };
  return { period:'dinner', label:'Dinner picks', terms:['paneer','biryani','noodles','khichdi','chicken','dal'] };
}

export async function suggestMeals(rawProfile, repository, now) {
  const profile = normalizeProfile(rawProfile);
  const {period,label,terms} = mealPeriod(now);
  const rows = await repository.findCandidateDishes({city:profile.city});
  const eligible = rows.filter(({dish,restaurant}) => terms.some(word=>dish.name.toLowerCase().includes(word)) &&
    evaluateEligibility(dish,restaurant,profile,{}).eligible).map(({dish,restaurant}) => ({
      dish,restaurant,etaMinutes:calculateEta(haversineKm({lat:profile.lat,lng:profile.lng},{lat:restaurant.lat,lng:restaurant.lng}),dish.prepMinutes)
    }));
  const chosen=[], seen=new Set();
  for (const row of rankCandidates(eligible)) {
    const base=row.dish.name.replace(/\s*\([^)]*\)\s*$/,'').toLowerCase();
    if (seen.has(base)) continue;
    seen.add(base);chosen.push(row);
    if (chosen.length===4) break;
  }
  return {period,label,dishes:chosen.map(row=>({...toDishDto(row),restaurant:row.restaurant.name,cuisine:row.restaurant.cuisine,eta:row.etaMinutes+' min'}))};
}