// Saved plans: a named, ordered list of days with meals — one day, a few, or weeks. Saving snapshots
// a date range (days without meals are left out). Loading lays the days onto the calendar from a
// start date, one per day, skipping days off; days that were one shared plan stay one, and a day
// that no longer fits the current targets gets its portions re-solved. Pure — no React, no writes.
import * as ops from '../core/planOps.js';
import { addDaysIso, weekStartOf, weekdayIndex } from './dates.js';

export const MAX_SAVE_DAYS = 28;

// The saved days that hold meals, in order: [{ i, day }]. `i` indexes entry.plan, which also keys
// planGroups and tags. Older saves are a Mon–Sun week with gaps; they read the same way.
export function savedDays(entry) {
  const out = [];
  ((entry && entry.plan) || []).forEach((day, i) => { if (day && Array.isArray(day.meals) && day.meals.length) out.push({ i, day }); });
  return out;
}

// Distinct recipe names in a saved plan, in order.
export function savedNames(entry) {
  const seen = new Set();
  savedDays(entry).forEach(({ day }) => day.meals.forEach((m) => seen.add(m.name)));
  return Array.from(seen);
}

// Snapshot n days from a date: { plan, planGroups, tags }, keyed by position in `plan`. Days that
// share one plan on the calendar (the same batch — across the week line too) share a group number here.
export function snapshotRange(plans, fromIso, n) {
  const plan = [], planGroups = {}, tags = {};
  const ids = {};
  for (let k = 0; k < n; k++) {
    const iso = addDaysIso(fromIso, k);
    const ws = weekStartOf(iso), di = weekdayIndex(iso);
    const w = plans && plans.weeks && plans.weeks[ws];
    const day = w && w.days && w.days[di];
    if (!day || !day.meals || !day.meals.length) continue;
    const i = plan.length;
    plan.push(JSON.parse(JSON.stringify(day)));
    const g = w.groups && w.groups[di];
    if (g) {
      const key = `${g.gen || ''}:${g.groupIndex}:${g.run || ws}`;
      if (!(key in ids)) ids[key] = Object.keys(ids).length;
      planGroups[i] = { groupIndex: ids[key] };
    }
    day.meals.forEach((_, mi) => { if (w.tags && w.tags[`${di}-${mi}`] === 'fresh') tags[`${i}-${mi}`] = 'fresh'; });
  }
  return { plan, planGroups, tags };
}

// Where each saved day goes when loaded from a date: [{ i, iso }]. Days off are skipped, so a
// six-day plan loaded on a Thursday with Sundays off runs Thu–Sat, then Mon–Wed.
export function landing(entry, fromIso, excluded) {
  const free = excluded || [];
  if (free.length >= 7) return [];
  let k = 0;
  return savedDays(entry).map(({ i }) => {
    while (free.includes(weekdayIndex(addDaysIso(fromIso, k)))) k++;
    return { i, iso: addDaysIso(fromIso, k++) };
  });
}

const MACRO_KEYS = ['calories', 'carbs', 'protein', 'fat'];

// Lay a saved plan onto the calendar from a date. Returns { plans, isos, adjusted } — adjusted when
// some day's portions were re-solved because it no longer fit the targets.
export function applySaved(plans, entry, fromIso, { excluded, T, overrides, emptyWeek }) {
  const spots = landing(entry, fromIso, excluded);
  const gen = Date.now();
  const weeks = { ...((plans && plans.weeks) || {}) };
  const opened = {};
  const fitted = {};
  const gids = {};
  let adjusted = false;
  const groupKey = (i) => { const g = entry.planGroups && entry.planGroups[i]; return g ? `${g.groupIndex}:${g.gen || ''}` : null; };
  spots.forEach(({ i, iso }) => {
    const ws = weekStartOf(iso), wd = weekdayIndex(iso);
    if (!opened[ws]) {
      const cur = weeks[ws] || emptyWeek(ws, T);
      weeks[ws] = { ...cur, days: cur.days.slice(), groups: { ...(cur.groups || {}) } };
      opened[ws] = true;
    }
    const w = weeks[ws];
    const src = entry.plan[i];
    const gk = groupKey(i);
    // Days of one shared plan get the same fitted day, so they stay one block.
    const ck = gk == null ? null : `${gk}|${src.meals.map((m) => m.name).join('|')}`;
    let day = ck ? fitted[ck] : null;
    if (!day) {
      day = src;
      if (!src.totals || !ops.zoneCheck(src.totals, T).ok) {
        const solved = ops.resolveDay(src, T, overrides);
        if (!src.totals || MACRO_KEYS.some((key) => Math.abs(solved.totals[key] - src.totals[key]) > 1)) adjusted = true;
        day = solved;
      }
      if (ck) fitted[ck] = day;
    }
    w.days[wd] = { ...JSON.parse(JSON.stringify(day)), day: wd, targets: ops.slimTargets(T) };
    if (gk == null) delete w.groups[wd];
    else {
      // One batch per saved shared plan: `run` (its first date here) keeps it one across week documents.
      if (!(gk in gids)) gids[gk] = { groupIndex: Object.keys(gids).length, gen, run: iso };
      w.groups[wd] = { ...gids[gk] };
    }
    w.eaten = ops.dropDayKeys(w.eaten, [wd]);
    w.servings = ops.dropDayKeys(w.servings, [wd]);
    w.tags = ops.dropDayKeys(w.tags, [wd]);
    src.meals.forEach((_, mi) => { if (entry.tags && entry.tags[`${i}-${mi}`] === 'fresh') w.tags[`${wd}-${mi}`] = 'fresh'; });
  });
  return { plans: { ...(plans || {}), weeks }, isos: spots.map((s) => s.iso), adjusted };
}
