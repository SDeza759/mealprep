// What has been bought, by food and by the day it was bought for:
//   plans.groceryChecked = { "Chicken Breast": { "2026-12-21": 412, … }, … }   (grams; scoops for powder)
// A tick on the list covers the days on screen and nothing else, so next week's list starts clean,
// a list that runs further only asks for the part still missing, and a plan that changed after
// shopping asks for the difference. Pure — no React, no writes.
import { addDaysIso, weekStartOf, weekdayIndex } from './dates.js';

export const POWDER = 'Protein Powder';

// { name: { iso: grams } } needed for n days from a date (portions counted).
export function needsFor(plans, fromIso, n) {
  const need = {};
  const add = (name, iso, g) => { (need[name] = need[name] || {})[iso] = ((need[name] || {})[iso] || 0) + g; };
  for (let k = 0; k < n; k++) {
    const iso = addDaysIso(fromIso, k);
    const w = plans && plans.weeks && plans.weeks[weekStartOf(iso)];
    const di = weekdayIndex(iso);
    const day = w && w.days && w.days[di];
    if (!day || !day.meals) continue;
    day.meals.forEach((m, mi) => { const p = (w.servings && w.servings[`${di}-${mi}`]) || 1; m.ingredients.forEach((i) => add(i.name, iso, i.grams * p)); });
    if (day.proteinShake) add(POWDER, iso, day.proteinShake.scoops || 1);
  }
  return need;
}

const sum = (byDate) => Object.values(byDate || {}).reduce((s, g) => s + g, 0);

// One line of the list: { total, had (bought for these days), left, done }.
export function lineState(checked, name, needByDate, fromIso, toIso) {
  const total = sum(needByDate);
  const mine = (checked && typeof checked[name] === 'object' && checked[name]) || {};
  const had = Object.keys(mine).reduce((s, iso) => (iso >= fromIso && iso <= toIso ? s + mine[iso] : s), 0);
  const left = Math.max(0, total - had);
  return { total, had, left, done: had > 0 && left <= Math.max(1, total * 0.03) };
}

const KEEP_DAYS = 60;
// Tick (buy what the days need) or untick one food for a range of dates; old entries are dropped.
export function setBought(checked, name, needByDate, on, fromIso, toIso) {
  const next = {};
  const oldest = addDaysIso(fromIso, -KEEP_DAYS);
  Object.entries(checked || {}).forEach(([k, v]) => {
    const keep = {};
    if (v && typeof v === 'object') Object.entries(v).forEach(([iso, g]) => { if (iso >= oldest && !(k === name && iso >= fromIso && iso <= toIso)) keep[iso] = g; });
    if (Object.keys(keep).length) next[k] = keep;
  });
  if (on) next[name] = { ...(next[name] || {}), ...needByDate };
  return next;
}
export function clearBought(checked, fromIso, toIso) {
  const next = {};
  Object.entries(checked || {}).forEach(([k, v]) => {
    const keep = {};
    if (v && typeof v === 'object') Object.entries(v).forEach(([iso, g]) => { if (iso < fromIso || iso > toIso) keep[iso] = g; });
    if (Object.keys(keep).length) next[k] = keep;
  });
  return next;
}

// Ticks from before dates were kept ({ name: true }) become ticks for the days around today.
export function datedChecks(plans, today) {
  const checked = plans && plans.groceryChecked;
  if (!checked || !Object.values(checked).some((v) => v === true)) return null;
  const need = needsFor(plans, addDaysIso(today, -1), 9);
  const next = {};
  Object.entries(checked).forEach(([k, v]) => { if (v === true) { if (need[k]) next[k] = need[k]; } else if (v && typeof v === 'object') next[k] = v; });
  return next;
}
