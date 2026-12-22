// Pure plan operations, ported from the old index.html App component. Every function takes the
// current plan and returns a new one — no React, no storage. The semantics that matter (see
// CLAUDE.md "Key Decisions") are preserved exactly:
//   • grouped days stay identical: an edit is computed ONCE from the interacted day and cloned to
//     every member of that day's plan-time group;
//   • manual re-solves anchor at the recipe as written (baseMealIngredients), never at the previous
//     solution;
//   • the solver decides the shake together with the amounts (never bolted on afterwards): none if
//     the meals can be on target alone, one if that is what puts the day on target; a day whose
//     shake the user removed (noShake) never gets one back until it is regenerated;
//   • the plan is a dense 7-array with nulls for days that have no entry.
import {
  RECIPES, PROTEIN_SHAKE, DAYS_NAMES, COOK_FRESH, state, solveDay,
  applyIngredientOverrides, selectVariant, round1, generatePlan,
} from './index.js';

export const DEFAULT_MEALS = 2;
export const MIN_MEALS = 1;
export const MAX_MEALS = 6;
export const SHORT_DAYS = DAYS_NAMES.map((d) => d.slice(0, 3));
export const EMPTY_TOTALS = Object.freeze({ calories: 0, carbs: 0, protein: 0, fat: 0 });
// Stand-in for a day with no plan entry. Read-only — never mutate it.
export const EMPTY_DAY = Object.freeze({ meals: [], totals: EMPTY_TOTALS, proteinShake: null });

// ---------- targets ----------
export function targetsFrom(t) {
  const calories = Number(t.calories) || 0;
  const carbPct = Number(t.carbPct) || 0, proteinPct = Number(t.proteinPct) || 0, fatPct = Number(t.fatPct) || 0;
  const pctSum = round1(carbPct + proteinPct + fatPct);
  return {
    calories,
    carbGrams: round1((calories * (carbPct / 100)) / 4),
    proteinGrams: round1((calories * (proteinPct / 100)) / 4),
    fatGrams: round1((calories * (fatPct / 100)) / 9),
    pctSum,
    // A tenth either way is rounding: 33.3 + 33.3 + 33.3 is a split a person means as thirds.
    pctValid: Math.abs(pctSum - 100) < 0.15 && calories > 0,
  };
}
// The part of the targets a day is judged by. Every planned day keeps the ones it was built for.
export function slimTargets(T) { return { calories: T.calories, carbGrams: T.carbGrams, proteinGrams: T.proteinGrams, fatGrams: T.fatGrams }; }
export function sameTargets(a, b) {
  return !!a && !!b && ['calories', 'carbGrams', 'proteinGrams', 'fatGrams'].every((k) => Math.abs((a[k] || 0) - (b[k] || 0)) < 0.5);
}

const MACROS = [
  { key: 'calories', tKey: 'calories', label: 'Calories' },
  { key: 'carbs', tKey: 'carbGrams', label: 'Carbs' },
  { key: 'protein', tKey: 'proteinGrams', label: 'Protein' },
  { key: 'fat', tKey: 'fatGrams', label: 'Fat' },
];

export function macroPcts(totals, T) {
  const out = {};
  for (const m of MACROS) out[m.key] = T[m.tKey] > 0 ? (totals[m.key] / T[m.tKey]) * 100 : 0;
  return out;
}

// The [95%,105%] zone on all four macros — the only fixed rule in the solver.
export function zoneCheck(totals, T) {
  const pcts = macroPcts(totals, T);
  const off = [];
  for (const m of MACROS) {
    const p = pcts[m.key];
    if (p < 95) off.push({ key: m.key, label: m.label, dir: 'low', pct: Math.round(p) });
    else if (p > 105) off.push({ key: m.key, label: m.label, dir: 'high', pct: Math.round(p) });
  }
  return { ok: off.length === 0, off, pcts };
}

export function zoneText(zone) {
  if (zone.ok) return 'All four inside the 95–105% zone';
  return zone.off.map((o) => `${o.label} ${o.dir} (${o.pct}%)`).join(' · ');
}

// ---------- day groups ----------
export function findDayGroup(groups, d) {
  for (let i = 0; i < groups.length; i++) if (groups[i].includes(d)) return i;
  return -1;
}
export function mealCountFor(mealCounts, d) { return (mealCounts && mealCounts[d]) || DEFAULT_MEALS; }

// `mealCounts` is sparse — densify before generating so what you see is what you get.
export function resolvedMealCounts(mealCounts) {
  const out = {};
  for (let d = 0; d < 7; d++) out[d] = mealCountFor(mealCounts, d);
  return out;
}

// Every day in a group must show one meal count; the group's lowest day index wins.
export function normalizedCounts(groups, mealCounts) {
  const next = { ...(mealCounts || {}) };
  (groups || []).forEach((g) => {
    if (!g.length) return;
    const lead = Math.min(...g);
    const val = next[lead] || DEFAULT_MEALS;
    g.forEach((d) => { next[d] = val; });
  });
  return next;
}

export const listText = (xs) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);
// Weekdays as runs, in the order given: [0,1,2] → ["Mon–Wed"], [0,2] → ["Mon", "Wed"], and a
// stretch that runs over the weekend, [6,0,1] → ["Sun–Tue"].
export function dayRuns(days) {
  const runs = [];
  days.forEach((d) => {
    const r = runs[runs.length - 1];
    if (r && (d - r[r.length - 1] + 7) % 7 === 1) r.push(d); else runs.push([d]);
  });
  return runs.map((r) => (r.length === 1 ? SHORT_DAYS[r[0]] : `${SHORT_DAYS[r[0]]}–${SHORT_DAYS[r[r.length - 1]]}`));
}
// "Mon–Wed", "Sun–Tue", "Mon, Wed and Fri". Pass the days in the order they are eaten (unit.order).
export function daysText(days) { return listText(dayRuns(days)); }
export function unitName(days) { return daysText(days); }

// The weekday a stretch starts on. A stretch is a weekly pattern, and normally it starts on its
// first weekday. One that touches both ends of the week in a single unbroken run — Sun–Tue, or
// Sat + Mon around a day off — runs over the weekend instead: it starts after its one gap. (Days
// off never break a run; a stretch that holds every planned day is a plain Mon–Sun week.)
export function unitStart(active, excluded) {
  const first = Math.min(...active);
  const planned = [];
  for (let d = 0; d < 7; d++) if (!(excluded || []).includes(d)) planned.push(d);
  if (active.length >= planned.length) return first;
  const isIn = (d) => active.includes(d);
  const starts = planned.filter((d, i) => isIn(d) && !isIn(planned[(i + planned.length - 1) % planned.length]));
  return starts.length === 1 && isIn(planned[0]) && isIn(planned[planned.length - 1]) ? starts[0] : first;
}

// The units the user plans against: one per group plus each ungrouped day; days off dropped.
// `days` are its weekdays Mon-first, `lead` the lowest (the key cook days and meal counts are
// stored under), `start` the weekday it begins on and `order` its days from there — the same as
// `days` unless the stretch runs over the weekend.
export function planningUnits(groups, excluded, mealCounts) {
  const units = [];
  const seen = {};
  const make = (key, groupIndex, active) => {
    const days = active.slice().sort((a, b) => a - b);
    const lead = days[0];
    const start = unitStart(days, excluded);
    const order = [];
    for (let k = 0; k < 7; k++) { const d = (start + k) % 7; if (days.includes(d)) order.push(d); }
    return { key, groupIndex, name: unitName(order), days, order, start, lead, meals: mealCountFor(mealCounts, lead) };
  };
  (groups || []).forEach((g, gi) => {
    const active = g.filter((d) => !excluded.includes(d));
    if (!active.length) return;
    active.forEach((d) => { seen[d] = true; });
    units.push(make(`g${gi}`, gi, active));
  });
  for (let d = 0; d < 7; d++) {
    if (seen[d] || excluded.includes(d)) continue;
    units.push(make(`d${d}`, -1, [d]));
  }
  units.sort((a, b) => a.lead - b.lead);
  return units;
}

export function unitForDay(units, d) { return units.find((u) => u.days.includes(d)) || null; }

// The cook day shown for a unit: the one picked in Week setup, else the day before shared meals start
// (cook Sunday for Mon–Wed, Saturday for Sun–Tue). A day on its own has none until one is picked.
// Stored under the unit's lowest weekday; NO_COOK_DAY = "none", on purpose.
export const NO_COOK_DAY = -1;
export function autoCookDay(unit) { return unit && unit.days.length > 1 ? ((unit.start ?? unit.lead) + 6) % 7 : null; }
export function cookDayFor(unit, cookDays) {
  if (!unit) return null;
  const v = cookDays ? cookDays[unit.lead] : null;
  if (v == null || v === '') return autoCookDay(unit);
  const n = Number(v);
  return Number.isInteger(n) && n >= 0 && n <= 6 ? n : null;
}
// Picked cook days survive a change of shape only for units whose days stayed the same.
export function carryCookDays(cookDays, before, after) {
  const sig = (u) => u.days.slice().sort((a, b) => a - b).join(',');
  const kept = {};
  (before || []).forEach((u) => { const v = cookDays ? cookDays[u.lead] : null; if (v != null && v !== '') kept[sig(u)] = v; });
  const out = {};
  (after || []).forEach((u) => { if (kept[sig(u)] != null) out[u.lead] = kept[sig(u)]; });
  return out;
}

// "New meals every N days": the week cut into N-day stretches from the first planned day; the planned
// days inside a stretch share one plan (a free day inside it is skipped, it does not restart the count).
// A stretch with one planned day is not a group.
export const EVERY_CHOICES = [1, 2, 3, 4, 7];
export function patternGroups(n, excluded) {
  const free = excluded || [];
  let start = 0;
  while (start < 7 && free.includes(start)) start++;
  const out = [];
  for (let a = start; a < 7; a += n) {
    const g = [];
    for (let d = a; d < Math.min(7, a + n); d++) if (!free.includes(d)) g.push(d);
    if (g.length > 1) out.push(g);
  }
  return out;
}
function groupsSig(groups, excluded) {
  const free = excluded || [];
  return (groups || []).map((g) => g.filter((d) => !free.includes(d)).sort((a, b) => a - b)).filter((g) => g.length > 1).map((g) => g.join(',')).sort().join('|');
}
// The choice the setup matches right now (the stored pick first — several can give the same week), or
// null for a custom week: one that fits no choice, or one the user is shaping by hand (`every: 'custom'`).
export function everyOf(dg) {
  if (dg.every === 'custom') return null;
  const now = groupsSig(dg.groups, dg.excluded);
  const tries = [dg.every, ...EVERY_CHOICES].filter((n) => EVERY_CHOICES.includes(n));
  for (let i = 0; i < tries.length; i++) if (groupsSig(patternGroups(tries[i], dg.excluded), dg.excluded) === now) return tries[i];
  return null;
}

// Snapshot of group membership at generation time: { dayIndex: { groupIndex } }.
export function groupSnapshot(groups) {
  const out = {};
  for (let d = 0; d < 7; d++) {
    const gi = findDayGroup(groups || [], d);
    if (gi !== -1) out[d] = { groupIndex: gi };
  }
  return out;
}

// A plan-time batch: the days generated (or loaded) together as one stretch. `gen` is the
// generation, `run` the first date of that stretch — two Sun–Tue stretches made by one Generate
// share a week document, a group index and a `gen`, and only `run` tells them apart.
export function sameBatch(a, b) {
  return !!a && !!b && a.groupIndex === b.groupIndex && (a.gen || null) === (b.gen || null) && (a.run || null) === (b.run || null);
}
export function sameMealNames(a, b) {
  if (!a || !b) return false;
  const am = a.meals || [], bm = b.meals || [];
  return am.length === bm.length && am.every((m, i) => m.name === bm[i].name);
}
// Days that share di's plan inside ONE week document (includes di), from the generation-time
// snapshot, so an edit reaches exactly the days the user sees grouped. Days from different batches
// are never members of each other, even with the same group index: a window that starts on Tuesday
// plans Tue–Wed together and leaves Monday's older plan alone. Members must also hold the same
// meals as di, so days that drifted apart are never edited as one.
export function planGroupMembers(days, planGroups, di) {
  const entry = planGroups && planGroups[di];
  if (!entry || !days) return [di];
  const members = [];
  for (let d = 0; d < 7; d++) {
    if (sameBatch(planGroups[d], entry) && days[d] && (d === di || sameMealNames(days[d], days[di]))) members.push(d);
  }
  return members.length ? members : [di];
}
// The same, across week documents: [{ ws, di }] in date order, the day itself included. A stretch
// that runs over the weekend lives in two documents; they join through `run`, which generating and
// loading write. Older plans carry none and stay inside their own week.
export function batchMembers(weeks, ws, di) {
  const doc = weeks && weeks[ws];
  if (!doc || !doc.days || !doc.days[di]) return [{ ws, di }];
  const out = planGroupMembers(doc.days, doc.groups, di).map((d) => ({ ws, di: d }));
  const entry = doc.groups && doc.groups[di];
  if (entry && entry.run) {
    Object.keys(weeks).forEach((ws2) => {
      const w = weeks[ws2];
      if (ws2 === ws || !w || !w.days || !w.groups) return;
      for (let d = 0; d < 7; d++) if (sameBatch(w.groups[d], entry) && sameMealNames(w.days[d], doc.days[di])) out.push({ ws: ws2, di: d });
    });
  }
  return out.sort((a, b) => (a.ws === b.ws ? a.di - b.di : a.ws < b.ws ? -1 : 1));
}
export function cloneDayTo(day, di) { const c = JSON.parse(JSON.stringify(day)); c.day = di; return c; }
// The cook day of a batch that is already on the calendar, from one of its days: Week setup's
// while the batch still fits one stretch there; otherwise — the setup changed since it was planned
// — the day before the batch starts. A day on its own has none unless one was picked.
export function batchCookDay(weeks, units, cookDays, ws, di) {
  const wds = batchMembers(weeks, ws, di).map((m) => m.di);
  const unit = unitForDay(units, wds[0]);
  if (unit && wds.every((d) => unit.days.includes(d))) return cookDayFor(unit, cookDays);
  return wds.length > 1 ? (wds[0] + 6) % 7 : null;
}

// ---------- solving ----------
// Re-anchor a meal's solve window at the recipe AS WRITTEN. Falls back to the meal's current
// ingredients when the recipe no longer exists (renames orphan old saved plans).
export function baseMealIngredients(meal) {
  const recipe = RECIPES.find((r) => r.name === (meal.originalName || meal.name));
  if (!recipe) return meal.ingredients;
  let src = recipe.ingredients;
  if (meal.variantLabel && recipe.variants) {
    const v = recipe.variants.find((x) => x.label === meal.variantLabel);
    if (v) src = v.ingredients;
  }
  return src;
}

function mealDataFor(meals, overrides) {
  return meals.map((m) => {
    const ings = baseMealIngredients(m).map((i) => ({ ...i, adjustment: null }));
    applyIngredientOverrides(ings, overrides || {});
    return {
      recipe: { name: m.name, tags: m.isBreakfast ? ['breakfast'] : [], selectedVariant: m.variantLabel ? { label: m.variantLabel } : null },
      ingredients: ings,
    };
  });
}

function sumMacros(ings) {
  const t = { calories: 0, carbs: 0, protein: 0, fat: 0 };
  ings.forEach((i) => { if (i.isSpice) return; t.calories += i.calories; t.carbs += i.carbs; t.protein += i.protein; t.fat += i.fat; });
  return t;
}
function roundTotals(t) { return { calories: round1(t.calories), carbs: round1(t.carbs), protein: round1(t.protein), fat: round1(t.fat) }; }
function cloneMeal(meal) { return { ...meal, ingredients: meal.ingredients.map((i) => ({ ...i })) }; }

// Rebuild one day from a fixed meal list. `shakeless` is the remove-shake path: no shake, and the
// day is marked noShake so later edits don't sneak one back. Returns { day, possible }:
// `possible` false = the solver has proven that no amounts put these meals on target.
function computeDay(srcDay, meals, T, overrides, { shakeless = false, quiet = false } = {}) {
  const isEmpty = meals.length === 0;
  const noShake = shakeless || !!srcDay.noShake;
  const mealData = mealDataFor(meals, overrides);
  const solved = isEmpty ? null
    : solveDay(mealData, T.calories, T.carbGrams, T.proteinGrams, T.fatGrams, { shake: noShake ? false : 'auto', suppressDiag: quiet });
  const totals = { calories: 0, carbs: 0, protein: 0, fat: 0 };
  const rebuilt = mealData.map((md, idx) => {
    const mt = sumMacros(md.ingredients);
    totals.calories += mt.calories; totals.carbs += mt.carbs; totals.protein += mt.protein; totals.fat += mt.fat;
    const src = meals[idx];
    return {
      originalName: src.originalName || src.name, name: src.name, cuisine: src.cuisine,
      isBreakfast: md.recipe.tags.includes('breakfast'), variantLabel: src.variantLabel || null,
      ingredients: md.ingredients, totalMacros: mt,
    };
  });
  // The shake is the solver's call, made with the amounts — the meals were sized around it.
  let proteinShake = null;
  if (solved && solved.planShake) {
    proteinShake = { ...PROTEIN_SHAKE };
    totals.calories += proteinShake.calories; totals.carbs += proteinShake.carbs;
    totals.protein += proteinShake.protein; totals.fat += proteinShake.fat;
  }
  const day = { ...srcDay, meals: rebuilt, totals: roundTotals(totals), proteinShake, targets: slimTargets(T) };
  if (shakeless) day.noShake = true;
  // Never claim "cannot be done" without proof — and not for a day whose shake the user removed,
  // where a shake might be exactly what is missing.
  return { day, possible: !solved || noShake || solved.reachable || !solved.proven };
}

// Array.from over all 7 indices — the plan may hold nulls and map would skip holes.
function writeMembers(days, members, computedDay) {
  const memberSet = new Set(members);
  return Array.from({ length: 7 }, (_, dayI) => {
    if (!memberSet.has(dayI)) return days[dayI] || null;
    const cloned = JSON.parse(JSON.stringify(computedDay));
    cloned.day = dayI;
    return cloned;
  });
}

export function makeMealFromRecipe(recipe, srcDay, mi, T) {
  // Pick the variant against the day's remaining budget (variants-only; the base of a variant
  // recipe is a placeholder). On the add path mi is one past the end, so every meal counts.
  let ings = recipe.ingredients, variantLabel = null;
  if (recipe.variants && recipe.variants.length > 0) {
    const used = { cal: 0, carbs: 0, pro: 0, fat: 0 };
    srcDay.meals.forEach((m, mealI) => {
      if (mealI === mi) return;
      m.ingredients.forEach((i) => { if (!i.isSpice) { used.cal += i.calories; used.carbs += i.carbs; used.pro += i.protein; used.fat += i.fat; } });
    });
    const tmp = { variants: recipe.variants, selectedVariant: null };
    selectVariant(tmp, Math.max(1, T.calories - used.cal), Math.max(0.1, T.carbGrams - used.carbs),
      Math.max(0.1, T.proteinGrams - used.pro), Math.max(0.1, T.fatGrams - used.fat));
    if (tmp.selectedVariant) { ings = tmp.selectedVariant.ingredients; variantLabel = tmp.selectedVariant.label; }
  }
  return {
    originalName: recipe.name, name: recipe.name, cuisine: recipe.cuisine,
    isBreakfast: recipe.tags.includes('breakfast'), variantLabel,
    ingredients: ings.map((i) => ({ ...i, adjustment: null })), totalMacros: { ...recipe.totalMacros },
  };
}

function dayWithRecipe({ srcDay, mi, recipe, T, overrides, isAdd, quiet }) {
  const newMeal = makeMealFromRecipe(recipe, srcDay, mi, T);
  const newMeals = isAdd
    ? srcDay.meals.map(cloneMeal).concat([newMeal])
    : srcDay.meals.map((m, i) => (i === mi ? newMeal : cloneMeal(m)));
  return computeDay(srcDay, newMeals, T, overrides, { quiet });
}

// What the day would be with this recipe in it — the very calculation swapMeal makes, so the swap
// list's "fits" is the result of the swap, never an estimate of it.
export function tryRecipe({ day: srcDay, mi, recipe, T, overrides, isAdd = false }) {
  const { day } = dayWithRecipe({ srcDay: srcDay || EMPTY_DAY, mi, recipe, T, overrides, isAdd, quiet: true });
  return { zone: zoneCheck(day.totals, T), kcal: day.meals[isAdd ? day.meals.length - 1 : mi].totalMacros.calories };
}

// Swap the meal at mi (or append when isAdd) and re-solve the day; cloned to the whole group.
export function swapMeal({ days, planGroups, di, mi, recipe, T, overrides, isAdd = false }) {
  const members = planGroupMembers(days, planGroups, di);
  const srcDay = days[di] || EMPTY_DAY;
  const { day, possible } = dayWithRecipe({ srcDay, mi, recipe, T, overrides, isAdd });
  return { days: writeMembers(days, members, day), members, zone: zoneCheck(day.totals, T), possible };
}

// Remove a meal and re-solve the rest. Removing the last meal empties the day (no solve, no shake).
export function removeMeal({ days, planGroups, di, mi, T, overrides }) {
  const srcDay = days[di];
  if (!srcDay || srcDay.meals.length < 1) return null;
  const members = planGroupMembers(days, planGroups, di);
  const remaining = srcDay.meals.filter((_, i) => i !== mi);
  const { day, possible } = computeDay(srcDay, remaining, T, overrides);
  return { days: writeMembers(days, members, day), members, zone: zoneCheck(day.totals, T), possible, isEmpty: remaining.length === 0 };
}

// Drop the day's shake and accept the best shakeless solve, even off-zone (user's call, S18).
export function removeShake({ days, planGroups, di, T, overrides }) {
  const srcDay = days[di];
  if (!srcDay || !srcDay.proteinShake) return null;
  const members = planGroupMembers(days, planGroups, di);
  const { day, possible } = computeDay(srcDay, srcDay.meals, T, overrides, { shakeless: true });
  return { days: writeMembers(days, members, day), members, zone: zoneCheck(day.totals, T), possible, shakeSlot: srcDay.meals.length };
}

// Re-solve a day's own meals against the targets (a saved plan loaded under different targets).
export function resolveDay(day, T, overrides) { return computeDay(day, day.meals.map(cloneMeal), T, overrides).day; }

export function densify(p) { return Array.from({ length: 7 }, (_, i) => p[i] || null); }

export function generateWeek({ T, overrides, groups, excluded, mealCounts }) {
  const p = generatePlan(T.calories, T.carbGrams, T.proteinGrams, T.fatGrams, overrides || {}, groups, excluded, null, resolvedMealCounts(mealCounts));
  return { days: densify(p), groups: groupSnapshot(groups) };
}

// Regenerate the given days of one week, keeping every other day. `groups` says which of them
// share one plan in this call (the app passes the batches it is filling, see fuel/batches.js);
// `expand` widens the selection to those full groups. Kept days and `seedNames` (recipes already
// used elsewhere in the same generation) seed the week tracker so nothing is duplicated. `entries`
// { di: batch entry | null } is what gets written to the plan's groups for the regenerated days;
// without it they are tagged with their group index and `gen`.
export function regenerateDays({ days, planGroups, selection, T, overrides, groups, excluded, mealCounts, expand = true, seedNames = null, gen = null, entries = null, prefs = null }) {
  const regenSet = new Set();
  selection.forEach((di) => {
    if (!expand) { if (!excluded.includes(di)) regenSet.add(di); return; }
    const gi = findDayGroup(groups, di);
    const members = gi !== -1 ? groups[gi] : [di];
    members.forEach((d) => { if (!excluded.includes(d)) regenSet.add(d); });
  });
  if (regenSet.size === 0) return null;
  const excludedForCall = [];
  for (let d = 0; d < 7; d++) if (!regenSet.has(d)) excludedForCall.push(d);
  const seed = { recipeNames: { ...(seedNames || {}) } };
  days.forEach((day, di) => {
    if (!day || regenSet.has(di) || excluded.includes(di)) return;
    day.meals.forEach((meal) => { seed.recipeNames[meal.name] = true; });
  });
  const p = generatePlan(T.calories, T.carbGrams, T.proteinGrams, T.fatGrams, overrides || {}, groups, excludedForCall, seed, resolvedMealCounts(mealCounts),
    prefs ? { ...prefs, have: Object.keys(seed.recipeNames) } : undefined);
  const nextDays = Array.from({ length: 7 }, (_, di) => (regenSet.has(di) ? (p[di] ? { ...p[di], targets: slimTargets(T) } : null) : days[di] || null));
  const nextGroups = { ...(planGroups || {}) };
  const names = [];
  regenSet.forEach((d) => {
    const gi = findDayGroup(groups, d);
    if (entries) { if (entries[d]) nextGroups[d] = { ...entries[d] }; else delete nextGroups[d]; }
    else if (gi !== -1) nextGroups[d] = gen ? { groupIndex: gi, gen } : { groupIndex: gi }; else delete nextGroups[d];
    if (nextDays[d]) nextDays[d].meals.forEach((m) => names.push(m.name));
  });
  return { days: nextDays, groups: nextGroups, regenSet: Array.from(regenSet), names };
}

// Weekly averages over days that actually hold meals (emptied and free days are skipped).
export function weeklySummary(days, excluded, T) {
  const active = (days || []).filter((day, di) => day && day.meals.length > 0 && !excluded.includes(di));
  const n = active.length;
  const sum = { calories: 0, carbs: 0, protein: 0, fat: 0 };
  active.forEach((d) => { sum.calories += d.totals.calories; sum.carbs += d.totals.carbs; sum.protein += d.totals.protein; sum.fat += d.totals.fat; });
  const avg = n ? { calories: round1(sum.calories / n), carbs: round1(sum.carbs / n), protein: round1(sum.protein / n), fat: round1(sum.fat / n) } : { ...EMPTY_TOTALS };
  return { n, sum, avg, pcts: n ? macroPcts(avg, T) : null };
}

export function shakeScoops(days) {
  let scoops = 0;
  (days || []).forEach((day) => { if (day && day.proteinShake) scoops += day.proteinShake.scoops; });
  return scoops;
}

// Remove every "di-mi" key whose day is in `daySet` (eaten marks, servings, batch tags).
export function dropDayKeys(map, daySet) {
  const set = new Set(daySet);
  const out = {};
  Object.keys(map || {}).forEach((k) => { if (!set.has(parseInt(k, 10))) out[k] = map[k]; });
  return out;
}

// The meals of a day that should not wait in the fridge (raw fish…): they start as cooked fresh.
export function freshSlots(day) { return ((day && day.meals) || []).map((m, mi) => (COOK_FRESH[m.originalName || m.name] ? mi : -1)).filter((mi) => mi >= 0); }

// How often each recipe has been planned, for the generator's rotation (it lives in the core's
// `state`, which is empty after every launch). Mutated in place, never rebound.
export function setRotation(counts) {
  state.recipeRotation.counts = { ...counts };
  state.recipeRotation.totalSlots = Object.values(counts).reduce((s, n) => s + n, 0);
}

// Can these targets be met with this person's recipes? One trial week, kept nowhere.
// → { days, on (days on target), misses: [{ label, dir, count }] most common first }.
export function trialWeek({ T, overrides, prefs, mealCounts, excluded }) {
  const keep = { ...state.recipeRotation.counts };
  setRotation({});
  const plan = generatePlan(T.calories, T.carbGrams, T.proteinGrams, T.fatGrams, overrides || {}, [], excluded || [], null, resolvedMealCounts(mealCounts), { ...(prefs || {}), quiet: true });
  setRotation(keep);
  const misses = {};
  let days = 0, on = 0;
  densify(plan).forEach((day) => {
    if (!day || !day.meals.length) return;
    days++;
    const z = zoneCheck(day.totals, T);
    if (z.ok) on++;
    z.off.forEach((o) => { const k = `${o.label} ${o.dir}`; (misses[k] = misses[k] || { label: o.label, dir: o.dir, count: 0 }).count++; });
  });
  return { days, on, misses: Object.values(misses).sort((a, b) => b.count - a.count) };
}

export const DAY_STRAIN = { high: 1100, low: 350 };
export function strainedUnits(units, calories) {
  return units.filter((u) => { const per = calories / u.meals; return per > DAY_STRAIN.high || per < DAY_STRAIN.low; });
}
