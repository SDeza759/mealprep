// Kitchen arithmetic for planned meals: when a batch is cooked, how long it keeps, which amounts a
// step needs and how much cooking liquid goes in. Pure — no React, no writes.
import { RECIPE_COOKING_DATA } from '../core/index.js';
import * as ops from '../core/planOps.js';
import { addDaysIso, parseIso, weekStartOf, weekdayIndex } from './dates.js';

// ---------- cook dates ----------
// The date a planned day's batch is cooked: the last such weekday up to its first day, or null.
export function cookDateOf(weeks, units, cookDays, ws, di) {
  const dow = ops.batchCookDay(weeks, units, cookDays, ws, di);
  if (dow == null) return null;
  const m = ops.batchMembers(weeks, ws, di)[0];
  const first = addDaysIso(m.ws, m.di);
  return addDaysIso(first, -((weekdayIndex(first) - dow + 7) % 7));
}

// The batches cooked on a date: [{ ws, di, isos, names, portions, done }].
export function cooksOn(weeks, units, cookDays, iso) {
  const out = [];
  for (let k = 0; k < 7; k++) {
    const d = addDaysIso(iso, k);
    const ws = weekStartOf(d), di = weekdayIndex(d);
    const w = weeks && weeks[ws];
    const day = w && w.days && w.days[di];
    if (!day || !day.meals.length) continue;
    const members = ops.batchMembers(weeks, ws, di);
    if (members[0].ws !== ws || members[0].di !== di) continue; // listed with its first day
    if (cookDateOf(weeks, units, cookDays, ws, di) !== iso) continue;
    const slots = day.meals.map((_, mi) => mi).filter((mi) => (w.tags || {})[`${di}-${mi}`] !== 'fresh');
    if (!slots.length) continue;
    let portions = 0, steps = 0;
    slots.forEach((mi) => {
      members.forEach((m) => { portions += (weeks[m.ws].servings && weeks[m.ws].servings[`${m.di}-${mi}`]) || 1; });
      const c = RECIPE_COOKING_DATA[day.meals[mi].originalName];
      steps += c && c.steps ? c.steps.length : 1;
    });
    const p = w.cook && w.cook[`day${di}`];
    out.push({ ws, di, isos: members.map((m) => addDaysIso(m.ws, m.di)), names: slots.map((mi) => day.meals[mi].name), portions, done: !!p && p.step >= steps });
  }
  return out;
}

// One cook-ahead meal of a batch as a single pot. The days can hold different amounts of the same
// meal (portions adjusted on some of them), so every day counts with its own.
// days = [{ iso, meal, servings }] → { portions, ingredients (totals), factor (for the liquid in the
// steps), sizes: [{ isos, kcal }] — one entry when every container is the same }.
export function potOf(days) {
  const map = {}, sizes = [];
  let portions = 0, factor = 0;
  days.forEach(({ iso, meal, servings }) => {
    portions += servings;
    factor += servings * mealScale(meal);
    meal.ingredients.forEach((i) => {
      if (map[i.name]) map[i.name].grams += i.grams * servings; else map[i.name] = { ...i, grams: i.grams * servings };
    });
    const kcal = Math.round(meal.totalMacros.calories);
    const same = sizes.find((s) => Math.abs(s.kcal - kcal) <= 1);
    if (same) same.isos.push(iso); else sizes.push({ isos: [iso], kcal });
  });
  return { portions, factor, ingredients: Object.values(map), sizes };
}

// ---------- keeping food ----------
// Cooked food keeps 3–4 days in the fridge (USDA). Portions eaten later than that are frozen.
export const FRIDGE_DAYS = 4;
export function keepSplit(isos, cookIso) {
  const age = (iso) => Math.round((parseIso(iso) - parseIso(cookIso)) / 86400000);
  return { fridge: isos.filter((d) => age(d) <= FRIDGE_DAYS), freeze: isos.filter((d) => age(d) > FRIDGE_DAYS) };
}

// ---------- amounts in steps ----------
const kcalOf = (ings) => ings.reduce((s, i) => s + (i.isSpice ? 0 : i.calories || 0), 0);
// How big a planned meal is against its recipe (1.8 = almost double).
export function mealScale(meal) {
  const base = kcalOf(ops.baseMealIngredients(meal));
  return base > 0 ? kcalOf(meal.ingredients) / base : 1;
}

const WORDS = { 'one and a half': 1.5, 'three quarters of a': 0.75, 'half a': 0.5, 'a third of a': 1 / 3, 'a quarter of a': 0.25, a: 1, one: 1, two: 2, three: 3 };
function readAmount(t) {
  const s = t.toLowerCase();
  if (s in WORDS) return WORDS[s];
  const m = /^(?:(\d+)\s+)?(\d+)\/(\d+)$/.exec(s);
  return m ? Number(m[1] || 0) + Number(m[2]) / Number(m[3]) : Number(s);
}
const FRACTIONS = [[0, ''], [0.25, '1/4'], [1 / 3, '1/3'], [0.5, '1/2'], [2 / 3, '2/3'], [0.75, '3/4'], [1, '']];
function fraction(v, fine) {
  if (!fine) v = Math.round(v * 2) / 2;
  const whole = Math.floor(v + 1e-9);
  const [f, text] = FRACTIONS.reduce((best, x) => (Math.abs(x[0] - (v - whole)) < Math.abs(best[0] - (v - whole)) ? x : best));
  const n = whole + (f === 1 ? 1 : 0);
  return { value: whole + f, text: [n || '', text].filter(Boolean).join(' ') || '1/4' };
}
function writeAmount(v, unit) {
  if (/^cup/i.test(unit)) { const f = fraction(v, v < 4); return `${f.text} ${f.value > 1 ? 'cups' : 'cup'}`; }
  if (/^ml$/i.test(unit)) return `${Math.max(10, Math.round(v / 10) * 10)} ml`;
  if (/^g$/i.test(unit)) return `${Math.max(1, Math.round(v))} g`;
  if (/^tea/i.test(unit) && v >= 3) { const f = fraction(v / 3, false); return `${f.text} ${f.value > 1 ? 'tablespoons' : 'tablespoon'}`; }
  const f = fraction(v, false);
  return `${f.text} ${unit.replace(/s$/i, '')}${f.value > 1 ? 's' : ''}`;
}
const AMOUNT = /\b(one and a half|three quarters of a|half a|a third of a|a quarter of a|\d+\s+\d\/\d|\d\/\d|\d+(?:\.\d+)?|a|one|two|three)\s+(cups?|ml|teaspoons?|tablespoons?|g)\b/gi;
// Recipes are written for one portion at recipe size, and their steps name the cooking liquid
// ("about 1 1/4 cups of water"). `factor` = portions × mealScale turns that into what this pot needs.
export function scaleStep(text, factor) {
  if (!(factor > 0) || Math.abs(factor - 1) < 0.08) return text;
  return text.replace(AMOUNT, (_, n, unit) => writeAmount(readAmount(n) * factor, unit));
}

// The ingredients a step talks about, in the order of the recipe. Full names first; then the plain
// noun ("the chicken", "the rice"), unless two ingredients of the recipe share it.
const PLAIN = new Set(['white', 'black', 'brown', 'green', 'red', 'yellow', 'ground', 'fresh', 'dried', 'whole', 'wheat', 'sweet', 'heavy', 'canned', 'evaporated', 'greek', 'sauce', 'paste', 'juice', 'powder', 'cheese', 'fillet', 'dry', 'frozen', 'lean', 'rolled', 'chili', 'bell', 'mix']);
const bare = (name) => name.toLowerCase().replace(/\(.*?\)/g, '').trim();
const wordRe = (w) => new RegExp(`(^|[^a-z])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/(ies|y)$/, '(?:y|ies)').replace(/(oes|o)$/, '(?:o|oes)').replace(/s$/, 's?')}(?:e?s)?(?=$|[^a-z])`, 'gi');
export function ingredientsIn(text, ingredients) {
  let left = ` ${text.toLowerCase()} `;
  const hit = new Set();
  ingredients.slice().sort((a, b) => bare(b.name).length - bare(a.name).length).forEach((ing) => {
    const re = wordRe(bare(ing.name));
    if (re.test(left)) { hit.add(ing.name); left = left.replace(wordRe(bare(ing.name)), '$1 '); }
  });
  const nouns = (ing) => bare(ing.name).split(/[^a-z]+/).filter((w) => w.length > 2 && !PLAIN.has(w));
  const owners = {};
  ingredients.forEach((ing) => { if (!ing.isSpice) nouns(ing).forEach((w) => { (owners[w] = owners[w] || []).push(ing.name); }); });
  ingredients.forEach((ing) => {
    if (hit.has(ing.name) || ing.isSpice) return;
    if (nouns(ing).some((w) => owners[w].filter((n) => !hit.has(n)).length === 1 && wordRe(w).test(left))) hit.add(ing.name);
  });
  return ingredients.filter((i) => hit.has(i.name));
}
