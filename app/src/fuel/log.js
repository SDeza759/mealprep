// The eaten log: what was actually eaten, by date. Checking a meal off stores a SNAPSHOT of it
// (name, cuisine, macros) under the date, keyed by recipe name — so later plan edits (swap, remove,
// regenerate, clear) never rewrite or erase history. Shape: { days: { [iso]: { [key]: entry } } }.
// Pure functions only; no React, no core imports (store.js uses this for its one-time migration).

export const SHAKE_KEY = '__shake';
const r1 = (x) => Math.round((Number(x) || 0) * 10) / 10;

// The log key of each meal in a day: its recipe name; a second copy of the same recipe gets "#2".
export function mealKeys(day) {
  const seen = {};
  return ((day && day.meals) || []).map((m) => {
    seen[m.name] = (seen[m.name] || 0) + 1;
    return seen[m.name] === 1 ? m.name : `${m.name}#${seen[m.name]}`;
  });
}

export function mealSnapshot(meal) {
  const t = meal.totalMacros || {};
  return { name: meal.name, cuisine: meal.cuisine || null, variant: meal.variantLabel || null, calories: r1(t.calories), carbs: r1(t.carbs), protein: r1(t.protein), fat: r1(t.fat) };
}
export function shakeSnapshot(shake) {
  return { name: 'Protein shake', cuisine: null, shake: true, calories: r1(shake.calories), carbs: r1(shake.carbs), protein: r1(shake.protein), fat: r1(shake.fat) };
}

// Key + snapshot for slot `mi` of a day (the shake is the slot after the meals), or null.
export function slotEntry(day, mi) {
  if (!day) return null;
  if (mi === day.meals.length) return day.proteinShake ? { key: SHAKE_KEY, snap: shakeSnapshot(day.proteinShake) } : null;
  const meal = day.meals[mi];
  return meal ? { key: mealKeys(day)[mi], snap: mealSnapshot(meal) } : null;
}

// What was eaten on a date, read against that date's plan (may be null):
//   slots[mi] — is planned meal mi checked; shake — is the planned shake checked;
//   extras — checked entries that are no longer in the plan (swapped out, removed, or the day cleared);
//   totals — everything eaten that day; count/planned — checked planned slots / planned slots.
export function eatenOn(log, iso, day) {
  const entries = (log && log.days && log.days[iso]) || {};
  const keys = mealKeys(day);
  const slots = keys.map((k) => !!entries[k]);
  const hasShake = !!(day && day.proteinShake);
  const shake = hasShake && !!entries[SHAKE_KEY];
  const inPlan = new Set(hasShake ? [...keys, SHAKE_KEY] : keys);
  const extras = Object.entries(entries).filter(([k]) => !inPlan.has(k)).map(([k, v]) => ({ key: k, ...v }));
  const totals = { calories: 0, carbs: 0, protein: 0, fat: 0 };
  Object.values(entries).forEach((e) => { totals.calories += e.calories; totals.carbs += e.carbs; totals.protein += e.protein; totals.fat += e.fat; });
  return {
    entries, keys, slots, shake, extras, totals,
    count: slots.filter(Boolean).length + (shake ? 1 : 0),
    planned: keys.length + (hasShake ? 1 : 0),
    any: Object.keys(entries).length > 0,
  };
}

// Toggle one entry on a date; empty dates are dropped.
export function toggleEntry(log, iso, key, snap) {
  const days = { ...((log && log.days) || {}) };
  const d = { ...(days[iso] || {}) };
  if (d[key]) delete d[key]; else d[key] = snap;
  if (Object.keys(d).length) days[iso] = d; else delete days[iso];
  return { ...(log || {}), days };
}

// One-time move of the old per-week eaten marks (plans.weeks[ws].eaten {"di-mi": true}) into the log,
// snapshotting the meal each mark pointed at. Returns { log, plans } when anything moved, else null.
export function migrateEatenMarks(plans, log, addDaysIso) {
  if (!plans || !plans.weeks) return null;
  let moved = false;
  const days = { ...((log && log.days) || {}) };
  const weeks = { ...plans.weeks };
  Object.entries(weeks).forEach(([ws, w]) => {
    if (!w || !w.eaten || !Object.keys(w.eaten).length) return;
    Object.keys(w.eaten).forEach((k) => {
      if (!w.eaten[k]) return;
      const [di, mi] = k.split('-').map(Number);
      const e = slotEntry(w.days && w.days[di], mi);
      if (!e) return;
      const iso = addDaysIso(ws, di);
      days[iso] = { ...(days[iso] || {}), [e.key]: e.snap };
    });
    weeks[ws] = { ...w, eaten: {} };
    moved = true;
  });
  return moved ? { log: { ...(log || {}), days }, plans: { ...plans, weeks } } : null;
}
