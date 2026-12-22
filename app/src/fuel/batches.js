// Batches on the calendar. Week setup describes stretches of weekdays that share meals; a batch is
// one such stretch on real dates (Mon 14 – Wed 16, or Sun 13 – Tue 15 across the week line). The
// rule everything here serves: days that share meals are planned, kept and replaced together.
//  - Generate plans whole batches: its dates run on to the end of any batch they cut into.
//  - A day whose batch already has a plan outside the dates being filled joins that plan (same
//    meals) instead of starting a new one; a day already in that plan is left alone.
// Pure — no React, no writes.
import * as ops from '../core/planOps.js';
import { addDaysIso, parseIso, weekStartOf, weekdayIndex } from './dates.js';

const dayDiff = (a, b) => Math.round((parseIso(b) - parseIso(a)) / 86400000);
export function windowDates(fromIso, n) { return Array.from({ length: Math.max(1, n) }, (_, i) => addDaysIso(fromIso, i)); }

// The dates of the batch a date belongs to, in order. A day on its own is a batch of one.
export function batchDates(unit, iso) {
  const first = addDaysIso(iso, -((weekdayIndex(iso) - unit.start + 7) % 7));
  return unit.order.map((d) => addDaysIso(first, (d - unit.start + 7) % 7));
}

// The dates Generate fills: n days from a date, run on to the end of every batch they touch.
// → { from, to, n (the real number of days), extra (days added), tail (the unit that added them) }.
export function wholeRange(units, fromIso, n) {
  let last = Math.max(1, n) - 1;
  let tail = null;
  for (let pass = 0; pass < 4; pass++) {
    let grew = false;
    for (let i = 0; i <= last; i++) {
      const iso = addDaysIso(fromIso, i);
      const unit = ops.unitForDay(units, weekdayIndex(iso));
      if (!unit) continue;
      const dates = batchDates(unit, iso);
      const end = dayDiff(fromIso, dates[dates.length - 1]);
      if (end > last) { last = end; tail = unit; grew = true; }
    }
    if (!grew) break;
  }
  return { from: fromIso, to: addDaysIso(fromIso, last), n: last + 1, extra: last + 1 - Math.max(1, n), tail };
}

const docOf = (weeks, iso) => (weeks && weeks[weekStartOf(iso)]) || null;
const dayAt = (weeks, iso) => { const w = docOf(weeks, iso); return (w && w.days && w.days[weekdayIndex(iso)]) || null; };
const entryAt = (weeks, iso) => { const w = docOf(weeks, iso); return (w && w.groups && w.groups[weekdayIndex(iso)]) || null; };
const hasMeals = (day) => !!(day && day.meals && day.meals.length);

// What filling these dates takes, batch by batch (days off are skipped):
//  - fresh { dates, meals, entry }: new meals, one plan for all of them;
//  - join { donor, dates }: empty days take the plan their batch already has on `donor`;
//  - kept: days already in that plan — left as they are.
// → { jobs, kept, replaced (planned days that get new meals) }.
export function planJobs(weeks, units, dates) {
  const batches = new Map();
  dates.forEach((iso) => {
    const unit = ops.unitForDay(units, weekdayIndex(iso));
    if (!unit) return;
    const all = batchDates(unit, iso);
    const key = `${unit.key}|${all[0]}`;
    if (!batches.has(key)) batches.set(key, { unit, all, want: [] });
    batches.get(key).want.push(iso);
  });
  const jobs = [];
  const kept = [];
  let replaced = 0;
  batches.forEach(({ unit, all, want }) => {
    const wanted = new Set(want);
    const donors = all.filter((d) => !wanted.has(d) && hasMeals(dayAt(weeks, d)) && entryAt(weeks, d));
    const before = donors.filter((d) => d < want[0]);
    const donor = before.length ? before[before.length - 1] : donors[0] || null;
    const fresh = [];
    const join = [];
    want.forEach((d) => {
      const cur = dayAt(weeks, d);
      if (!donor) fresh.push(d);
      else if (!hasMeals(cur)) join.push(d);
      else if (ops.sameBatch(entryAt(weeks, d), entryAt(weeks, donor)) && ops.sameMealNames(cur, dayAt(weeks, donor))) kept.push(d);
      else fresh.push(d);
    });
    if (join.length) jobs.push({ kind: 'join', donor, dates: join });
    if (fresh.length) {
      jobs.push({ kind: 'fresh', dates: fresh, meals: unit.meals, entry: unit.days.length > 1 ? { groupIndex: unit.groupIndex, run: all[0] } : null });
      replaced += fresh.filter((d) => hasMeals(dayAt(weeks, d))).length;
    }
  });
  return { jobs, kept, replaced };
}

// Regenerating a batch that is already on the calendar: the days that share (ws, di)'s plan get
// new meals together, wherever they are. It keeps its place in the pattern (group index and run),
// with a new generation.
export function regenJob(weeks, units, ws, di) {
  const members = ops.batchMembers(weeks, ws, di);
  const dates = members.map((m) => addDaysIso(m.ws, m.di));
  const doc = weeks[ws];
  const entry = (doc && doc.groups && doc.groups[di]) || null;
  const unit = ops.unitForDay(units, di);
  const day = doc && doc.days && doc.days[di];
  const meals = unit ? unit.meals : Math.max(ops.MIN_MEALS, hasMeals(day) ? day.meals.length : ops.DEFAULT_MEALS);
  return { kind: 'fresh', dates, meals, entry: entry || dates.length > 1 ? { groupIndex: entry ? entry.groupIndex : -1, run: (entry && entry.run) || dates[0] } : null };
}

// How often each recipe has been planned in the last half year and ahead, one count per batch —
// what the generator's rotation starts from. Dates about to be filled are left out.
export function plannedCounts(weeks, skipDates, sinceIso) {
  const skip = new Set(skipDates);
  const seen = new Set();
  const counts = {};
  Object.keys(weeks || {}).forEach((ws) => {
    const w = weeks[ws];
    ((w && w.days) || []).forEach((day, di) => {
      if (!hasMeals(day)) return;
      const iso = addDaysIso(ws, di);
      if (iso < sinceIso || skip.has(iso)) return;
      const g = w.groups && w.groups[di];
      const batch = g ? `${g.gen || ''}:${g.groupIndex}:${g.run || ws}` : iso;
      day.meals.forEach((m) => {
        const name = m.originalName || m.name;
        const key = `${batch}|${name}`;
        if (seen.has(key)) return;
        seen.add(key);
        counts[name] = (counts[name] || 0) + 1;
      });
    });
  });
  return counts;
}
// Recipes planned from two weeks before to one week after these dates — the days themselves
// included, so asking for new meals does not bring the same ones back.
export function recentNames(weeks, dates) {
  const from = addDaysIso(dates[0], -14), to = addDaysIso(dates[dates.length - 1], 7);
  const out = {};
  for (let iso = from; iso <= to; iso = addDaysIso(iso, 1)) {
    const day = dayAt(weeks, iso);
    if (hasMeals(day)) day.meals.forEach((m) => { out[m.originalName || m.name] = true; });
  }
  return out;
}

// Carry the jobs out on a copy of `weeks`. ctx: { T, overrides, mealCounts, emptyWeek, gen, prefs } —
// prefs = { food, favorites, reuse }, what the person asked the generator to respect.
// A fresh batch is generated in the week its first day falls in — with that week's other batches,
// so the week still avoids repeating a recipe — and copied onto its days in the next week.
// → { weeks, isos (every date filled) }.
export function applyJobs(weeksIn, jobs, { T, overrides, mealCounts, emptyWeek, gen, prefs }) {
  const weeks = { ...(weeksIn || {}) };
  const opened = {};
  const isos = [];
  const open = (ws) => {
    if (!opened[ws]) {
      const cur = weeks[ws] || emptyWeek(ws, T);
      weeks[ws] = { ...cur, days: (cur.days || Array(7).fill(null)).slice(), groups: { ...(cur.groups || {}) }, eaten: { ...(cur.eaten || {}) }, servings: { ...(cur.servings || {}) }, tags: { ...(cur.tags || {}) } };
      opened[ws] = true;
    }
    return weeks[ws];
  };
  // Put one day's plan on a date. Portions and fresh tags there start over; `fresh` lists the meal
  // indexes cooked fresh in the plan being copied.
  const put = (iso, day, entry, fresh) => {
    const wd = weekdayIndex(iso);
    const w = open(weekStartOf(iso));
    w.days[wd] = ops.cloneDayTo(day, wd);
    if (entry) w.groups[wd] = { ...entry }; else delete w.groups[wd];
    w.eaten = ops.dropDayKeys(w.eaten, [wd]);
    w.servings = ops.dropDayKeys(w.servings, [wd]);
    w.tags = ops.dropDayKeys(w.tags, [wd]);
    (fresh || []).forEach((mi) => { w.tags[`${wd}-${mi}`] = 'fresh'; });
    isos.push(iso);
  };

  // Joins first: they copy plans that already exist, and a week should know those meals before it
  // picks new ones.
  jobs.filter((j) => j.kind === 'join').forEach((j) => {
    const day = dayAt(weeks, j.donor);
    if (!hasMeals(day)) return;
    const src = docOf(weeks, j.donor);
    const dwd = weekdayIndex(j.donor);
    const fresh = day.meals.map((_, mi) => mi).filter((mi) => src.tags && src.tags[`${dwd}-${mi}`] === 'fresh');
    j.dates.forEach((d) => put(d, day, entryAt(weeks, j.donor), fresh));
  });

  // Fresh batches, week by week. The generator is told what has been planned lately.
  const newDates = jobs.filter((j) => j.kind === 'fresh').flatMap((j) => j.dates).sort();
  let known = prefs || {};
  if (newDates.length) {
    ops.setRotation(plannedCounts(weeksIn, newDates, addDaysIso(newDates[0], -182)));
    known = { ...known, recent: recentNames(weeksIn, newDates) };
  }
  const byWeek = {};
  jobs.filter((j) => j.kind === 'fresh' && j.dates.length).forEach((j) => {
    const ws = weekStartOf(j.dates[0]);
    const here = j.dates.filter((d) => weekStartOf(d) === ws);
    const call = byWeek[ws] || (byWeek[ws] = { selection: [], groups: [], entries: {}, counts: {}, copies: [] });
    const entry = j.entry ? { groupIndex: j.entry.groupIndex, gen, run: j.entry.run } : null;
    const wds = here.map(weekdayIndex);
    wds.forEach((wd) => { call.selection.push(wd); call.entries[wd] = entry; call.counts[wd] = j.meals; });
    if (wds.length > 1) call.groups.push(wds);
    call.copies.push({ from: j.dates[0], to: j.dates.filter((d) => weekStartOf(d) !== ws), entry });
  });
  const seedNames = {};
  Object.keys(byWeek).sort().forEach((ws) => {
    const call = byWeek[ws];
    const cur = open(ws);
    const r = ops.regenerateDays({
      days: cur.days, planGroups: cur.groups, selection: call.selection, T, overrides, groups: call.groups, excluded: [],
      mealCounts: { ...ops.resolvedMealCounts(mealCounts), ...call.counts }, expand: false, seedNames, gen, entries: call.entries, prefs: known,
    });
    if (!r) return;
    r.names.forEach((nm) => { seedNames[nm] = true; });
    weeks[ws] = { ...cur, days: r.days, groups: r.groups, eaten: ops.dropDayKeys(cur.eaten, r.regenSet), servings: ops.dropDayKeys(cur.servings, r.regenSet), tags: ops.dropDayKeys(cur.tags, r.regenSet) };
    opened[ws] = false; // the next open() copies the new arrays before writing to them
    r.regenSet.forEach((wd) => {
      if (!r.days[wd]) return;
      isos.push(addDaysIso(ws, wd));
      ops.freshSlots(r.days[wd]).forEach((mi) => { weeks[ws].tags[`${wd}-${mi}`] = 'fresh'; });
    });
    call.copies.forEach((c) => {
      const day = dayAt(weeks, c.from);
      if (hasMeals(day)) c.to.forEach((d) => put(d, day, c.entry, ops.freshSlots(day)));
    });
  });
  return { weeks, isos: isos.sort() };
}

// Fit planned days to other targets, keeping their meals: every date in `isos` is re-solved, once
// per batch so its days stay identical. → the new week documents.
export function refitDays(weeksIn, isos, { T, overrides }) {
  const weeks = { ...(weeksIn || {}) };
  const copied = {};
  const fitted = {};
  isos.forEach((iso) => {
    const ws = weekStartOf(iso), di = weekdayIndex(iso);
    const day = dayAt(weeks, iso);
    if (!hasMeals(day)) return;
    const g = entryAt(weeks, iso);
    const key = g ? `${g.gen || ''}:${g.groupIndex}:${g.run || ws}|${day.meals.map((m) => m.name).join('|')}` : iso;
    if (!fitted[key]) fitted[key] = ops.resolveDay(day, T, overrides);
    if (!copied[ws]) { weeks[ws] = { ...weeks[ws], days: weeks[ws].days.slice() }; copied[ws] = true; }
    weeks[ws].days[di] = ops.cloneDayTo(fitted[key], di);
  });
  return weeks;
}
