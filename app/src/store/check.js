// Two jobs that keep a person's data whole: reading documents that may be damaged (a hand-edited
// backup, a half-written file) and joining a backup to what is already here. Pure functions.
import { normalizeDaygroups } from './migrate.js';

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const num = (v) => typeof v === 'number' && Number.isFinite(v);
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const MACROS = ['calories', 'carbs', 'protein', 'fat'];
const macrosOk = (m) => isObj(m) && MACROS.every((k) => num(m[k]));
const add = (list) => { const t = { calories: 0, carbs: 0, protein: 0, fat: 0 }; list.forEach((x) => MACROS.forEach((k) => { t[k] += x[k]; })); return t; };
const pick = (o, ok) => Object.fromEntries(Object.entries(isObj(o) ? o : {}).filter(([k, v]) => ok(v, k)));

// A day the app can show, or null. Totals that are missing are added up again.
function cleanDay(day) {
  if (!isObj(day) || !Array.isArray(day.meals)) return null;
  const meals = [];
  for (const m of day.meals) {
    if (!isObj(m) || typeof m.name !== 'string' || !Array.isArray(m.ingredients)) return null;
    if (!m.ingredients.every((i) => isObj(i) && typeof i.name === 'string' && num(i.grams) && (i.isSpice || macrosOk(i)))) return null;
    meals.push({ ...m, originalName: m.originalName || m.name, totalMacros: macrosOk(m.totalMacros) ? m.totalMacros : add(m.ingredients.filter((i) => !i.isSpice)) });
  }
  const shake = isObj(day.proteinShake) && macrosOk(day.proteinShake) ? day.proteinShake : null;
  return { ...day, meals, proteinShake: shake, totals: macrosOk(day.totals) ? day.totals : add([...meals.map((m) => m.totalMacros), ...(shake ? [shake] : [])]) };
}

// → { docs: what can be used, dropped: number of pieces that could not be read }.
export function cleanDocs(input) {
  const docs = {};
  let dropped = 0;
  const days = (list) => list.map((d) => { if (d == null) return null; const c = cleanDay(d); if (!c) dropped++; return c; });
  const readers = {
    settings: (v) => {
      if (!isObj(v)) return null;
      const out = { ...v };
      if (v.targets != null) {
        const t = pick(v.targets, (x) => num(Number(x)) && x !== '');
        const sum = Number(t.carbPct) + Number(t.proteinPct) + Number(t.fatPct);
        if (Number(t.calories) > 0 && Math.abs(sum - 100) < 1) out.targets = t; else { delete out.targets; dropped++; }
      }
      if (v.planDays != null && !(Number.isInteger(v.planDays) && v.planDays >= 1 && v.planDays <= 28)) delete out.planDays;
      if (v.food != null) {
        const names = (a) => (Array.isArray(a) ? a.filter((x) => typeof x === 'string') : []);
        if (isObj(v.food)) out.food = { groups: names(v.food.groups), ingredients: names(v.food.ingredients), recipes: names(v.food.recipes), maxMinutes: num(v.food.maxMinutes) && v.food.maxMinutes > 0 ? v.food.maxMinutes : null };
        else delete out.food;
      }
      if (v.notifications != null && !isObj(v.notifications)) delete out.notifications;
      return out;
    },
    daygroups: (v) => {
      const g = normalizeDaygroups(v);
      if (!g) return null;
      const wd = (d) => Number.isInteger(d) && d >= 0 && d <= 6;
      return { ...g, groups: g.groups.filter(Array.isArray).map((x) => x.filter(wd)).filter((x) => x.length), excluded: g.excluded.filter(wd), mealCounts: pick(g.mealCounts, (n) => Number.isInteger(n) && n >= 1 && n <= 6) };
    },
    plans: (v) => {
      if (!isObj(v)) return null;
      const weeks = {};
      Object.entries(isObj(v.weeks) ? v.weeks : {}).forEach(([ws, w]) => {
        if (!ISO.test(ws) || !isObj(w) || !Array.isArray(w.days)) { dropped++; return; }
        const list = days(Array.from({ length: 7 }, (_, i) => w.days[i] || null));
        weeks[ws] = {
          ...w, weekStart: ws, days: list, groups: pick(w.groups, (g, di) => isObj(g) && !!list[di]), eaten: isObj(w.eaten) ? w.eaten : {},
          servings: pick(w.servings, (n) => num(n) && n >= 1), tags: pick(w.tags, (t) => typeof t === 'string'),
          ...(w.cook != null ? { cook: pick(w.cook, (c) => isObj(c) && num(c.step) && isObj(c.checked)) } : {}),
        };
      });
      return { ...v, weeks, groceryChecked: pick(v.groceryChecked, (x) => x === true || (isObj(x) && Object.entries(x).every(([iso, g]) => ISO.test(iso) && num(g)))) };
    },
    log: (v) => {
      if (!isObj(v)) return null;
      const out = {};
      Object.entries(isObj(v.days) ? v.days : {}).forEach(([iso, d]) => {
        if (!ISO.test(iso) || !isObj(d)) { dropped++; return; }
        const good = pick(d, (e) => isObj(e) && typeof e.name === 'string' && macrosOk(e));
        dropped += Object.keys(d).length - Object.keys(good).length;
        if (Object.keys(good).length) out[iso] = good;
      });
      return { ...v, days: out, targets: pick(v.targets, (t) => isObj(t) && num(t.calories) && t.calories > 0) };
    },
    savedPlans: (v) => {
      if (!Array.isArray(v)) return null;
      return v.filter((e) => { const ok = isObj(e) && typeof e.name === 'string' && Array.isArray(e.plan); if (!ok) dropped++; return ok; }).map((e) => ({ ...e, plan: days(e.plan) }));
    },
    favorites: (v) => (isObj(v) ? pick(v, (x) => !!x) : null),
    overrides: (v) => (isObj(v) ? pick(v, isObj) : null),
    stats: (v) => (isObj(v) && Array.isArray(v.plans) ? { ...v, plans: v.plans.filter(isObj) } : null),
    plan: (v) => (isObj(v) && Array.isArray(v.days) ? { ...v, days: days(Array.from({ length: 7 }, (_, i) => v.days[i] || null)) } : null),
  };
  Object.entries(input || {}).forEach(([k, v]) => {
    if (v == null) return;
    const read = readers[k];
    const out = read ? read(v) : isObj(v) ? v : null;
    if (out) docs[k] = out; else dropped++;
  });
  return { docs, dropped };
}

// Add a backup to what is here. Nothing here is replaced: the file only fills what is missing —
// days without meals, checks not made yet, saved plans and favorites not there. Settings and week
// setup come from the file only when there are none.
export function mergeDocs(mine, file) {
  const out = {};
  const both = (a, b) => ({ ...(b || {}), ...(a || {}) });
  Object.entries(file).forEach(([k, theirs]) => {
    const own = mine[k];
    if (own == null) { out[k] = theirs; return; }
    if (k === 'plans') {
      const weeks = { ...(own.weeks || {}) };
      Object.entries(theirs.weeks || {}).forEach(([ws, w]) => {
        const cur = weeks[ws];
        if (!cur) { weeks[ws] = w; return; }
        const next = { ...cur, days: cur.days.slice(), groups: { ...cur.groups }, servings: { ...cur.servings }, tags: { ...cur.tags } };
        w.days.forEach((day, di) => {
          if (!day || (next.days[di] && next.days[di].meals.length)) return;
          next.days[di] = day;
          if (w.groups && w.groups[di]) next.groups[di] = w.groups[di]; else delete next.groups[di];
          ['servings', 'tags'].forEach((f) => Object.entries(w[f] || {}).forEach(([key, v]) => { if (parseInt(key, 10) === di) next[f][key] = v; }));
        });
        weeks[ws] = next;
      });
      const checked = { ...(theirs.groceryChecked || {}) };
      Object.entries(own.groceryChecked || {}).forEach(([n, v]) => { checked[n] = isObj(v) && isObj(checked[n]) ? both(v, checked[n]) : v; });
      out[k] = { ...theirs, ...own, weeks, groceryChecked: checked };
    } else if (k === 'log') {
      const days = { ...(theirs.days || {}) };
      Object.entries(own.days || {}).forEach(([iso, d]) => { days[iso] = both(d, days[iso]); });
      out[k] = { ...theirs, ...own, days, targets: both(own.targets, theirs.targets) };
    } else if (k === 'savedPlans') {
      const names = new Set(own.map((e) => e.name));
      const same = (e) => own.some((x) => x.name === e.name && JSON.stringify(x.plan) === JSON.stringify(e.plan));
      const extra = theirs.filter((e) => !same(e)).map((e) => {
        let name = e.name;
        for (let i = 2; names.has(name); i++) name = `${e.name} (${i})`;
        names.add(name);
        return { ...e, name };
      });
      out[k] = [...own, ...extra];
    } else if (k === 'stats') {
      const key = (p) => String(p.id || p.date || JSON.stringify(p));
      const have = new Set((own.plans || []).map(key));
      out[k] = { ...theirs, ...own, plans: [...(own.plans || []), ...(theirs.plans || []).filter((p) => !have.has(key(p)))] };
    } else if (k === 'favorites' || k === 'overrides') out[k] = both(own, theirs);
    else out[k] = own;
  });
  return out;
}
