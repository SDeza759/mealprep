// Amounts split into a main figure and an optional secondary one, so screens can set the main
// figure large and the alternative small: '322 g' + '11.4 oz', '1.32 lb' + '21.2 oz'.
import { GROCERY_COUNTABLE, round1 } from '../core/index.js';
import { MEAT_INGREDIENTS, getUnitDisplay, spiceDisplay } from '../core/display.js';

const OZ = 28.3495;

// One ingredient inside a meal or recipe. Recipe amounts stay in grams (that is what the solver
// scales); meats also show ounces for imperial users; eggs are counted.
export function amountParts(ing, units) {
  if (ing.isSpice) return { main: spiceDisplay(ing.grams), alt: null };
  const count = getUnitDisplay(ing.name, ing.grams);
  if (count) return { main: count, alt: null };
  const g = `${Math.round(ing.grams)} g`;
  if (units === 'imperial' && MEAT_INGREDIENTS.has(ing.name)) return { main: g, alt: `${round1(ing.grams / OZ)} oz` };
  return { main: g, alt: null };
}

// A grocery or cook-day line ({ name, totalGrams, isSpice }). Store-scale units: decimal pounds with
// ounces beside them (imperial), grams or kilos (metric); eggs counted; spices in teaspoons.
export function groceryParts(item, units) {
  if (item.isSpice) return { main: `~${Math.max(1, Math.round(item.totalGrams / 3))} tsp`, alt: null };
  const gc = GROCERY_COUNTABLE[item.name];
  if (gc) {
    const n = Math.ceil(item.totalGrams / gc.gPerUnit);
    return { main: `${n} ${n === 1 ? gc.unit : gc.plural}`, alt: null };
  }
  const g = item.totalGrams;
  if (units === 'metric') return { main: g >= 1000 ? `${round1(g / 1000)} kg` : `${Math.round(g)} g`, alt: null };
  const oz = g / OZ;
  return { main: `${Math.round((oz / 16) * 100) / 100} lb`, alt: `${round1(oz)} oz` };
}

export function groceryText(item, units) {
  const p = groceryParts(item, units);
  return p.alt ? `${p.main} (${p.alt})` : p.main;
}
